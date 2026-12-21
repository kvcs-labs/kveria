import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  getWorkbenchTranslations,
  McpStatusSection,
  SettingsDialog,
  type McpStatusResultUi,
} from "../../apps/desktop/src/workbench/index.ts";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

function makeStatus(
  overrides: Partial<McpStatusResultUi> = {},
): McpStatusResultUi {
  return {
    generatedAt: "2026-12-21T00:00:00.000Z",
    globalEnabled: true,
    airGapped: false,
    localServer: {
      status: "running",
      enabled: true,
      transport: "stdio",
      vaultId: "vault-main",
      clientId: "acp:session-1",
      readOnly: true,
      allowlistedCapabilities: ["vault:read", "mcp:client"],
      allowlistedTools: [
        {
          name: "kvcs_query_closure",
          qualifiedName: "kvcs_query_closure",
          capability: "vault:read",
          readOnly: true,
        },
        {
          name: "canvas_get",
          capability: "vault:read",
          readOnly: true,
        },
      ],
      recentErrors: [],
    },
    connections: [
      {
        id: "docs",
        displayName: "Docs MCP",
        transport: "remote",
        protocol: "streamable-http",
        status: "connected",
        target: "https://docs.example.com",
        capability: "network:outbound",
        attachedAt: "2026-12-20T23:55:00.000Z",
        allowlistedTools: [
          {
            name: "search_docs",
            qualifiedName: "mcp__docs__search_docs",
            capability: "mcp:client",
            readOnly: true,
          },
        ],
        recentErrors: [],
      },
    ],
    connectionsTruncated: false,
    recentErrors: [
      {
        source: "local-mcp",
        code: "CAPABILITY_DENIED",
        summary: "Denied vault read for [REDACTED_PATH].",
        serverId: "kveria-local-mcp",
        occurredAt: "2026-12-20T23:58:00.000Z",
      },
    ],
    recentErrorsTruncated: false,
    ...overrides,
  };
}

function makeDisabledStatus(): McpStatusResultUi {
  return makeStatus({
    localServer: {
      status: "disabled",
      enabled: false,
      transport: "none",
      vaultId: "vault-main",
      readOnly: true,
      allowlistedCapabilities: [],
      allowlistedTools: [],
      recentErrors: [],
    },
    connections: [],
    recentErrors: [],
  });
}

describe("MCP status Settings diagnostics surface", () => {
  test("renders active Local MCP and /mcp telemetry with localized en/zh-CN copy and refresh control", () => {
    const status = makeStatus();
    const enHtml = renderToStaticMarkup(
      <McpStatusSection
        locale="en"
        mcpStatus={status}
        loading={false}
        error={null}
        onRefresh={() => undefined}
      />,
    );
    expect(enHtml).toContain('data-testid="kveria-mcp-status-panel"');
    expect(enHtml).toContain("MCP &amp; Agent Diagnostics");
    expect(enHtml).toContain("Local MCP Server");
    expect(enHtml).toContain('data-testid="kveria-mcp-local-server"');
    expect(enHtml).toContain('data-mcp-status="running"');
    expect(enHtml).toContain("Running");
    expect(enHtml).toContain("vault-main");
    expect(enHtml).toContain("vault:read");
    expect(enHtml).toContain("kvcs_query_closure");
    expect(enHtml).toContain("canvas_get");
    expect(enHtml).toContain("Docs MCP");
    expect(enHtml).toContain("https://docs.example.com");
    expect(enHtml).toContain("mcp__docs__search_docs");
    expect(enHtml).toContain("CAPABILITY_DENIED");
    expect(enHtml).toContain("Denied vault read for [REDACTED_PATH].");
    expect(enHtml).toContain('data-testid="kveria-mcp-status-refresh"');
    expect(enHtml).toContain("Refresh MCP Status");
    expect(enHtml).toContain("Global MCP/Plugin Switch: Enabled");
    expect(enHtml).toContain("Air-Gapped: Off");

    const zhHtml = renderToStaticMarkup(
      <McpStatusSection
        locale="zh-CN"
        mcpStatus={status}
        loading
        error="MCP 状态刷新失败"
        onRefresh={() => undefined}
      />,
    );
    expect(zhHtml).toContain("MCP 与 Agent 诊断");
    expect(zhHtml).toContain("本地 MCP 服务");
    expect(zhHtml).toContain("运行中");
    expect(zhHtml).toContain("/mcp 客户端连接");
    expect(zhHtml).toContain("最近错误摘要");
    expect(zhHtml).toContain("正在刷新...");
    expect(zhHtml).toContain('data-testid="kveria-mcp-status-error"');
    expect(zhHtml).toContain("MCP 状态刷新失败");
  });

  test("renders honest disabled, empty, unavailable, and loading states", () => {
    const disabledHtml = renderToStaticMarkup(
      <McpStatusSection
        locale="en"
        mcpStatus={makeDisabledStatus()}
        onRefresh={() => undefined}
      />,
    );
    expect(disabledHtml).toContain('data-mcp-status="disabled"');
    expect(disabledHtml).toContain("Disabled");
    expect(disabledHtml).toContain(
      "No Local MCP server is active in this desktop session.",
    );
    expect(disabledHtml).toContain(
      'data-testid="kveria-mcp-connections-empty"',
    );
    expect(disabledHtml).toContain(
      "No external /mcp client connections are attached.",
    );
    expect(disabledHtml).toContain(
      'data-testid="kveria-mcp-recent-errors-empty"',
    );
    expect(disabledHtml).toContain("No recent MCP errors.");

    const unavailableHtml = renderToStaticMarkup(
      <McpStatusSection locale="en" mcpStatus={null} loading error={null} />,
    );
    expect(unavailableHtml).toContain(
      'data-testid="kveria-mcp-status-unavailable"',
    );
    expect(unavailableHtml).toContain(
      "MCP status is unavailable in this host.",
    );
    expect(unavailableHtml).toContain("Refreshing...");
    expect(unavailableHtml).toContain("disabled");

    const zhUnavailableHtml = renderToStaticMarkup(
      <McpStatusSection locale="zh-CN" mcpStatus={null} />,
    );
    expect(zhUnavailableHtml).toContain("当前宿主环境无法提供 MCP 状态。");
  });

  test("integrates the diagnostics panel into SettingsDialog Hardware & Diagnostics", () => {
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const status = makeStatus();
    const html = renderToStaticMarkup(
      <SettingsDialog
        open
        activeSection="hardware"
        locale="en"
        theme="light"
        appearance={store.getState().appearance}
        editorBehavior={store.getState().editorBehavior}
        vimPreviewEnabled={false}
        keymapOverrides={{}}
        hardwareAcceleration
        hardwareAccelerationRestartRequired={false}
        gpuStatus={null}
        mcpStatus={status}
        mcpStatusLoading={false}
        mcpStatusError={null}
        onRefreshMcpStatus={() => undefined}
        privacyCost={store.getState().privacyCostSettings}
        plugins={store.getState().installedPlugins}
        pluginNotice={null}
        pluginError={null}
        onClose={() => undefined}
        onSelectSection={() => undefined}
        onSelectLocale={() => undefined}
        onSelectTheme={() => undefined}
        onUpdateAppearance={() => undefined}
        onUpdateEditorBehavior={() => undefined}
        onToggleVimPreview={() => undefined}
        onUpdateKeymapOverrides={() => undefined}
        onToggleHardwareAcceleration={() => undefined}
        onRunVaultDoctor={() => undefined}
        onUpdatePrivacyCost={() => undefined}
        onTogglePlugin={() => undefined}
        onImportKvpkg={() => undefined}
        onDismissPluginBanner={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="kveria-settings-section-hardware"');
    expect(html).toContain('data-testid="kveria-gpu-status-summary"');
    expect(html).toContain('data-testid="kveria-mcp-status-panel"');
    expect(html).toContain("MCP &amp; Agent Diagnostics");
    expect(html).toContain("Docs MCP");
    expect(html).toContain("Refresh MCP Status");
  });

  test("store refresh action hydrates telemetry, exposes loading, and sanitizes failures", async () => {
    const status = makeStatus();
    let resolveStatus: ((value: McpStatusResultUi) => void) | undefined;
    (globalThis as { window?: unknown }).window = {
      kveria: {
        getMcpStatus: () =>
          new Promise<McpStatusResultUi>((resolve) => {
            resolveStatus = resolve;
          }),
      },
    };
    const store = createWorkbenchStore({ isFirstLaunch: false, locale: "en" });
    const pending = store.getState().refreshMcpStatus();
    expect(store.getState().mcpStatusLoading).toBe(true);
    resolveStatus?.(status);
    await pending;
    expect(store.getState().mcpStatusLoading).toBe(false);
    expect(store.getState().mcpStatusError).toBeNull();
    expect(store.getState().mcpStatus?.localServer.status).toBe("running");
    expect(store.getState().mcpStatus?.connections[0]?.id).toBe("docs");

    (globalThis as { window?: unknown }).window = {
      kveria: {
        getMcpStatus: () =>
          Promise.reject(
            new Error(
              "CAPABILITY_DENIED at /home/alice/secret with sk-proj-synthetic00000001",
            ),
          ),
      },
    };
    await store.getState().refreshMcpStatus();
    expect(store.getState().mcpStatusLoading).toBe(false);
    expect(store.getState().mcpStatusError).toBe(
      getWorkbenchTranslations("en").errorCodeCapabilityDenied,
    );
    expect(store.getState().mcpStatusError).not.toContain("/home/alice");
    expect(store.getState().mcpStatusError).not.toContain(
      "sk-proj-synthetic00000001",
    );

    (globalThis as { window?: unknown }).window = { kveria: {} };
    await store.getState().refreshMcpStatus();
    expect(store.getState().mcpStatus).toBeNull();
    expect(store.getState().mcpStatusError).toBeNull();

    const enCatalog = getWorkbenchTranslations("en");
    const zhCatalog = getWorkbenchTranslations("zh-CN");
    expect(enCatalog.settingsMcpSection.trim().length).toBeGreaterThan(0);
    expect(zhCatalog.settingsMcpSection.trim().length).toBeGreaterThan(0);
  });
});
