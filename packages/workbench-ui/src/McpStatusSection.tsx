import { useId, type ReactElement } from "react";
import type { LocaleId } from "@kveria/core";
import {
  getWorkbenchTranslations,
  type McpClientConnectionStatusUi,
  type McpLocalServerStatusUi,
  type McpStatusErrorSummaryUi,
  type McpStatusResultUi,
  type McpStatusToolSummaryUi,
} from "@kveria/workbench-state";

/** Props accepted by `McpStatusSection`. */
export interface McpStatusSectionProps {
  /** Active UI locale used to select localized copy. */
  readonly locale: LocaleId;
  /** Latest bounded redacted MCP telemetry snapshot, or `null` when unavailable. */
  readonly mcpStatus: McpStatusResultUi | null;
  /** Whether a status refresh request is currently in flight. */
  readonly loading?: boolean;
  /** Optional localized sanitized refresh failure message. */
  readonly error?: string | null;
  /** Callback invoked when the user requests a fresh status snapshot. */
  readonly onRefresh?: () => void;
}

function getLocalStatusLabel(
  status: McpLocalServerStatusUi["status"],
  t: ReturnType<typeof getWorkbenchTranslations>,
): string {
  switch (status) {
    case "running":
      return t.settingsMcpLocalStatusRunning;
    case "disabled":
      return t.settingsMcpLocalStatusDisabled;
    case "error":
      return t.settingsMcpLocalStatusError;
    case "unavailable":
      return t.settingsMcpLocalStatusUnavailable;
  }
}

function getConnectionStatusLabel(
  status: McpClientConnectionStatusUi["status"],
  t: ReturnType<typeof getWorkbenchTranslations>,
): string {
  switch (status) {
    case "connected":
      return t.settingsMcpConnectionStatusConnected;
    case "disconnected":
      return t.settingsMcpConnectionStatusDisconnected;
    case "error":
      return t.settingsMcpConnectionStatusError;
  }
}

function getStatusBadgeColors(
  status:
    McpLocalServerStatusUi["status"] | McpClientConnectionStatusUi["status"],
): { readonly borderColor: string; readonly color: string } {
  if (status === "running" || status === "connected") {
    return {
      borderColor: "var(--status-success)",
      color: "var(--status-success)",
    };
  }
  if (status === "error") {
    return {
      borderColor: "var(--status-danger)",
      color: "var(--status-danger)",
    };
  }
  if (status === "disabled" || status === "disconnected") {
    return {
      borderColor: "var(--status-warning)",
      color: "var(--status-warning)",
    };
  }
  return {
    borderColor: "var(--border-subtle)",
    color: "var(--text-muted)",
  };
}

function formatCountLabel(template: string, count: number): string {
  return template.replace("{count}", String(count));
}

function getErrorSourceLabel(
  error: McpStatusErrorSummaryUi,
  t: ReturnType<typeof getWorkbenchTranslations>,
): string {
  return error.source === "local-mcp"
    ? t.settingsMcpErrorSourceLocal
    : t.settingsMcpErrorSourceClient;
}

function renderToolChips(
  tools: readonly McpStatusToolSummaryUi[],
  emptyLabel: string,
  testIdPrefix: string,
): ReactElement {
  if (tools.length === 0) {
    return <span style={{ color: "var(--text-muted)" }}>{emptyLabel}</span>;
  }
  return (
    <ul className="flex flex-wrap gap-1.5">
      {tools.map((tool) => (
        <li
          key={tool.qualifiedName ?? tool.name}
          data-testid={`${testIdPrefix}-${tool.name}`}
          className="rounded-full border px-2 py-0.5 font-mono text-[11px]"
          style={{
            borderColor: "var(--border-subtle)",
            backgroundColor: "var(--surface-elevated)",
          }}
          title={tool.capability !== undefined ? tool.capability : undefined}
        >
          {tool.qualifiedName ?? tool.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings diagnostics panel for the Kveria Local MCP server and `/mcp`
 * client connections. Renders honest disabled, empty, error, and unavailable
 * states from bounded K-10 redacted telemetry without exposing source text,
 * prompts, credentials, or host filesystem paths.
 *
 * @param props Locale, telemetry snapshot, loading/error flags, and refresh callback.
 * @returns Accessible MCP diagnostics section for Hardware & Diagnostics.
 */
export function McpStatusSection({
  locale,
  mcpStatus,
  loading = false,
  error = null,
  onRefresh,
}: McpStatusSectionProps): ReactElement {
  const t = getWorkbenchTranslations(locale);
  const headingId = useId();
  const localHeadingId = useId();
  const connectionsHeadingId = useId();
  const errorsHeadingId = useId();

  return (
    <section
      data-testid="kveria-mcp-status-panel"
      aria-labelledby={headingId}
      className="space-y-3 rounded-lg border p-3"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3
            id={headingId}
            className="text-xs font-semibold uppercase tracking-wide"
          >
            {t.settingsMcpSection}
          </h3>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
            {t.settingsMcpHint}
          </p>
        </div>
        <button
          type="button"
          data-testid="kveria-mcp-status-refresh"
          onClick={onRefresh}
          disabled={loading || onRefresh === undefined}
          aria-busy={loading}
          className="kveria-btn kveria-btn-tonal px-3 py-1 text-xs font-semibold"
        >
          {loading ? t.settingsMcpRefreshing : t.settingsMcpRefreshButton}
        </button>
      </div>

      {error !== null && (
        <p
          role="alert"
          data-testid="kveria-mcp-status-error"
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: "var(--status-danger)",
            color: "var(--status-danger)",
          }}
        >
          {error}
        </p>
      )}

      {mcpStatus === null ? (
        <p
          role="status"
          data-testid="kveria-mcp-status-unavailable"
          className="text-xs"
          style={{ color: "var(--text-muted)" }}
        >
          {t.settingsMcpUnavailable}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              data-testid="kveria-mcp-global-state"
              data-mcp-global-enabled={mcpStatus.globalEnabled}
              className="rounded-full border px-2 py-0.5 font-semibold"
              style={{
                borderColor: mcpStatus.globalEnabled
                  ? "var(--status-success)"
                  : "var(--status-warning)",
                color: mcpStatus.globalEnabled
                  ? "var(--status-success)"
                  : "var(--status-warning)",
              }}
            >
              {mcpStatus.globalEnabled
                ? t.settingsMcpGlobalEnabled
                : t.settingsMcpGlobalDisabled}
            </span>
            <span
              data-testid="kveria-mcp-airgap-state"
              data-mcp-airgap={mcpStatus.airGapped}
              className="rounded-full border px-2 py-0.5 font-semibold"
              style={{
                borderColor: mcpStatus.airGapped
                  ? "var(--status-warning)"
                  : "var(--border-subtle)",
                color: mcpStatus.airGapped
                  ? "var(--status-warning)"
                  : "var(--text-muted)",
              }}
            >
              {mcpStatus.airGapped
                ? t.settingsMcpAirGapOn
                : t.settingsMcpAirGapOff}
            </span>
            <span style={{ color: "var(--text-muted)" }}>
              {t.settingsMcpGeneratedAtLabel}: {mcpStatus.generatedAt}
            </span>
          </div>

          <section
            aria-labelledby={localHeadingId}
            data-testid="kveria-mcp-local-server"
            data-mcp-status={mcpStatus.localServer.status}
            className="space-y-2 rounded-lg border p-3"
            style={{
              backgroundColor: "var(--surface-elevated)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 id={localHeadingId} className="text-xs font-semibold">
                {t.settingsMcpLocalHeading}
              </h4>
              <span
                data-testid="kveria-mcp-local-status"
                className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                style={getStatusBadgeColors(mcpStatus.localServer.status)}
              >
                {getLocalStatusLabel(mcpStatus.localServer.status, t)}
              </span>
            </div>
            {mcpStatus.localServer.status !== "running" && (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                {t.settingsMcpLocalDisabledHint}
              </p>
            )}
            <dl className="grid gap-2 text-xs sm:grid-cols-2">
              <div>
                <dt style={{ color: "var(--text-muted)" }}>
                  {t.settingsMcpTransportLabel}
                </dt>
                <dd className="font-mono font-semibold">
                  {mcpStatus.localServer.transport === "stdio"
                    ? t.settingsMcpTransportStdio
                    : t.settingsMcpTransportNone}
                </dd>
              </div>
              {mcpStatus.localServer.vaultId !== undefined && (
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.settingsMcpVaultLabel}
                  </dt>
                  <dd className="font-mono font-semibold">
                    {mcpStatus.localServer.vaultId}
                  </dd>
                </div>
              )}
              {mcpStatus.localServer.clientId !== undefined && (
                <div>
                  <dt style={{ color: "var(--text-muted)" }}>
                    {t.settingsMcpClientIdLabel}
                  </dt>
                  <dd className="font-mono font-semibold">
                    {mcpStatus.localServer.clientId}
                  </dd>
                </div>
              )}
              <div>
                <dt style={{ color: "var(--text-muted)" }}>
                  {t.settingsMcpReadOnlyBadge} / {t.settingsMcpReadWriteBadge}
                </dt>
                <dd className="font-semibold">
                  {mcpStatus.localServer.readOnly
                    ? t.settingsMcpReadOnlyBadge
                    : t.settingsMcpReadWriteBadge}
                </dd>
              </div>
            </dl>
            <div className="space-y-1 text-xs">
              <div style={{ color: "var(--text-muted)" }}>
                {t.settingsMcpCapabilitiesLabel}
              </div>
              {mcpStatus.localServer.allowlistedCapabilities.length === 0 ? (
                <span style={{ color: "var(--text-muted)" }}>
                  {t.settingsMcpNoneListed}
                </span>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {mcpStatus.localServer.allowlistedCapabilities.map(
                    (capability) => (
                      <li
                        key={capability}
                        className="rounded-full border px-2 py-0.5 font-mono text-[11px]"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        {capability}
                      </li>
                    ),
                  )}
                </ul>
              )}
            </div>
            <div className="space-y-1 text-xs">
              <div style={{ color: "var(--text-muted)" }}>
                {t.settingsMcpToolsLabel}
              </div>
              {renderToolChips(
                mcpStatus.localServer.allowlistedTools,
                t.settingsMcpNoneListed,
                "kveria-mcp-local-tool",
              )}
            </div>
          </section>

          <section
            aria-labelledby={connectionsHeadingId}
            data-testid="kveria-mcp-connections"
            className="space-y-2"
          >
            <h4 id={connectionsHeadingId} className="text-xs font-semibold">
              {t.settingsMcpConnectionsHeading}
            </h4>
            {mcpStatus.connections.length === 0 ? (
              <p
                role="status"
                data-testid="kveria-mcp-connections-empty"
                className="text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                {t.settingsMcpConnectionsEmpty}
              </p>
            ) : (
              <ul className="space-y-2">
                {mcpStatus.connections.map((connection) => (
                  <li
                    key={connection.id}
                    data-testid={`kveria-mcp-connection-${connection.id}`}
                    data-mcp-status={connection.status}
                    className="space-y-2 rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: "var(--surface-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold">
                          {connection.displayName}
                        </div>
                        <div
                          className="font-mono text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {connection.id} · {connection.transport}
                          {connection.protocol !== undefined
                            ? ` (${connection.protocol})`
                            : ""}
                        </div>
                      </div>
                      <span
                        className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                        style={getStatusBadgeColors(connection.status)}
                      >
                        {getConnectionStatusLabel(connection.status, t)}
                      </span>
                    </div>
                    <dl className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.settingsMcpConnectionTargetLabel}
                        </dt>
                        <dd className="font-mono break-all">
                          {connection.target}
                        </dd>
                      </div>
                      <div>
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.settingsMcpConnectionCapabilityLabel}
                        </dt>
                        <dd className="font-mono">{connection.capability}</dd>
                      </div>
                      <div>
                        <dt style={{ color: "var(--text-muted)" }}>
                          {t.settingsMcpConnectionAttachedLabel}
                        </dt>
                        <dd className="font-mono">{connection.attachedAt}</dd>
                      </div>
                    </dl>
                    <div className="space-y-1">
                      <div style={{ color: "var(--text-muted)" }}>
                        {t.settingsMcpToolsLabel}
                      </div>
                      {renderToolChips(
                        connection.allowlistedTools,
                        t.settingsMcpNoneListed,
                        `kveria-mcp-connection-${connection.id}-tool`,
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {mcpStatus.connectionsTruncated && (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {formatCountLabel(
                  t.settingsMcpConnectionsTruncated,
                  mcpStatus.connections.length,
                )}
              </p>
            )}
          </section>

          <section
            aria-labelledby={errorsHeadingId}
            data-testid="kveria-mcp-recent-errors"
            className="space-y-2"
          >
            <h4 id={errorsHeadingId} className="text-xs font-semibold">
              {t.settingsMcpRecentErrorsHeading}
            </h4>
            {mcpStatus.recentErrors.length === 0 ? (
              <p
                role="status"
                data-testid="kveria-mcp-recent-errors-empty"
                className="text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                {t.settingsMcpRecentErrorsEmpty}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {mcpStatus.recentErrors.map((summary, index) => (
                  <li
                    key={`${summary.source}:${summary.serverId ?? ""}:${summary.code}:${summary.occurredAt ?? ""}:${index}`}
                    data-testid={`kveria-mcp-error-${index}`}
                    className="rounded-lg border px-2.5 py-2 text-xs"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          borderColor: "var(--border-subtle)",
                          color: "var(--text-muted)",
                        }}
                      >
                        {getErrorSourceLabel(summary, t)}
                      </span>
                      <code className="font-mono font-semibold">
                        {summary.code}
                      </code>
                      {summary.serverId !== undefined && (
                        <span
                          className="font-mono text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {summary.serverId}
                        </span>
                      )}
                      {summary.occurredAt !== undefined && (
                        <span
                          className="font-mono text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {summary.occurredAt}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-words">{summary.summary}</p>
                  </li>
                ))}
              </ul>
            )}
            {mcpStatus.recentErrorsTruncated && (
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {formatCountLabel(
                  t.settingsMcpErrorsTruncated,
                  mcpStatus.recentErrors.length,
                )}
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
