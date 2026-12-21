import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvMap } from "@kveria/core";
import {
  IPC_CHANNELS,
  MCP_STATUS_LIMITS,
  sanitizeMcpStatusSnapshot,
  validateMcpStatusRequest,
  validateMcpStatusResult,
  type McpStatusDefaults,
  type McpStatusResult,
  type McpStatusSnapshot,
} from "@kveria/desktop-ipc";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  registerIpcHandlers,
  type IpcErrorCode,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-mcp-status-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string): EnvMap {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  };
}

function createInMemoryIpcPair(
  senderFrameUrl: string | null = "app://kveria/index.html",
): {
  readonly ipcMain: IpcMainLike;
  readonly ipcRenderer: IpcRendererLike;
  readonly handlers: Map<string, IpcMainInvokeHandler>;
} {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No IPC handler registered for channel: ${channel}`);
      }
      return await handler(
        senderFrameUrl === null
          ? { senderFrame: undefined }
          : { senderFrame: { url: senderFrameUrl } },
        payload,
      );
    },
  };
  return { ipcMain, ipcRenderer, handlers };
}

async function expectProtocolError(
  promise: Promise<unknown>,
  expectedCode: IpcErrorCode,
): Promise<IpcProtocolError> {
  try {
    await promise;
    throw new Error(`Expected IpcProtocolError(${expectedCode}).`);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(expectedCode);
      return error;
    }
    throw error;
  }
}

function makeDefaults(
  overrides: Partial<McpStatusDefaults> = {},
): McpStatusDefaults {
  return {
    globalEnabled: true,
    airGapped: false,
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
    ...overrides,
  };
}

const FAKE_API_KEY = ["sk", "proj", "synthetic00000001"].join("-");
const FAKE_GH_TOKEN = ["ghp", "synthetic00000001"].join("_");
const FAKE_JWT = [
  "eyJhbGciOiJIUzI1NiJ9",
  "syntheticPayload01",
  "syntheticSignature01",
].join(".");

describe("kveria:mcp:status IPC contract, redaction, and handler", () => {
  test("registers the mcpStatus invoke channel and validates request payloads fail-closed", () => {
    expect(IPC_CHANNELS.mcpStatus).toBe("kveria:mcp:status");
    expect(Object.keys(IPC_CHANNELS)).toHaveLength(102);

    expect(validateMcpStatusRequest(undefined)).toEqual({});
    expect(validateMcpStatusRequest({})).toEqual({});
    expect(validateMcpStatusRequest({ serverId: "docs-mcp" })).toEqual({
      serverId: "docs-mcp",
    });

    expect(() => validateMcpStatusRequest(null)).toThrow(IpcProtocolError);
    expect(() => validateMcpStatusRequest([])).toThrow(IpcProtocolError);
    expect(() => validateMcpStatusRequest({ serverId: "BAD SERVER" })).toThrow(
      IpcProtocolError,
    );
    try {
      validateMcpStatusRequest({ serverId: "BAD SERVER" });
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(IpcProtocolError);
      if (error instanceof IpcProtocolError) {
        expect(error.code).toBe("INVALID_IDENTIFIER");
        expect(error.channel).toBe(IPC_CHANNELS.mcpStatus);
      }
    }
    try {
      validateMcpStatusRequest({ unexpected: true });
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(IpcProtocolError);
      if (error instanceof IpcProtocolError) {
        expect(error.code).toBe("INVALID_PAYLOAD");
      }
    }
    try {
      validateMcpStatusRequest(
        JSON.parse('{"__proto__":{"polluted":true}}') as unknown,
      );
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(IpcProtocolError);
      if (error instanceof IpcProtocolError) {
        expect(error.code).toBe("PROTOTYPE_POLLUTION_REJECTED");
      }
    }
  });

  test("sanitizes disabled/empty snapshots deterministically and enforces bounds and K-10 redaction", () => {
    const empty = sanitizeMcpStatusSnapshot(
      {},
      {
        defaults: makeDefaults(),
        nowIso: () => "2026-12-21T00:00:00.000Z",
      },
    );
    expect(empty).toEqual({
      generatedAt: "2026-12-21T00:00:00.000Z",
      globalEnabled: true,
      airGapped: false,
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
      connectionsTruncated: false,
      recentErrors: [],
      recentErrorsTruncated: false,
    });
    expect(validateMcpStatusResult(empty)).toEqual(empty);

    const secretErrorSummary = [
      `Failed reading /home/alice/private/notes.md with ${FAKE_API_KEY}`,
      `Authorization: Bearer ${FAKE_JWT} and ${FAKE_GH_TOKEN}`,
      "Windows path C:\\Users\\alice\\vault.jsonc",
      `https://user:pass@example.com/mcp?token=${FAKE_GH_TOKEN}`,
    ].join(" | ");

    const snapshot: McpStatusSnapshot = {
      generatedAt: "2026-12-21T01:02:03.000Z",
      globalEnabled: true,
      airGapped: true,
      localServer: {
        status: "running",
        enabled: true,
        transport: "stdio",
        vaultId: "vault-main",
        clientId: "acp:session-1",
        readOnly: false,
        allowlistedCapabilities: [
          "vault:read",
          "vault:write",
          "mcp:client",
          "vault:read",
          "bad capability",
        ],
        allowlistedTools: [
          {
            name: "kvcs_query_closure",
            capability: "vault:read",
            readOnly: true,
          },
          {
            name: "canvas_add_nodes",
            qualifiedName: "canvas_add_nodes",
            capability: "vault:write",
            destructive: false,
          },
          {
            name: "bad tool name",
          },
        ],
        recentErrors: [
          {
            source: "local-mcp",
            code: "CAPABILITY_DENIED",
            summary: secretErrorSummary,
            occurredAt: "2026-12-21T01:00:00.000Z",
          },
        ],
      },
      connections: [
        {
          id: "zeta",
          displayName: `Zeta ${FAKE_API_KEY}`,
          transport: "remote",
          protocol: "sse",
          status: "connected",
          target: `https://user:pass@mcp.example.com:8443/private?token=${FAKE_GH_TOKEN}#frag`,
          capability: "network:outbound",
          attachedAt: "2026-12-21T00:50:00.000Z",
          allowlistedTools: [
            {
              name: "search",
              qualifiedName: "mcp__zeta__search",
              capability: "mcp:client",
              readOnly: true,
            },
          ],
          recentErrors: [
            {
              source: "mcp-client",
              code: "connection_timeout",
              summary: `Timed out calling /opt/tools/zeta-mcp with ${FAKE_GH_TOKEN}`,
              occurredAt: "2026-12-21T00:55:00.000Z",
            },
          ],
        },
        {
          id: "alpha",
          displayName: "Alpha",
          transport: "stdio",
          status: "error",
          target: "/home/alice/bin/alpha-mcp",
          capability: "process:spawn",
          attachedAt: "2026-12-21T00:40:00.000Z",
          allowlistedTools: [
            {
              name: "echo",
              qualifiedName: "mcp__alpha__echo",
            },
          ],
          recentErrors: [
            {
              source: "mcp-client",
              code: "BINARY_NOT_ALLOWED",
              summary: "Process spawn denied for /home/alice/bin/alpha-mcp.",
              occurredAt: "2026-12-21T00:45:00.000Z",
            },
          ],
        },
        {
          id: "Bad Id",
          displayName: "Invalid",
          transport: "custom",
          status: "connected",
          target: "mem://invalid",
          capability: "mcp:client",
          attachedAt: "2026-12-21T00:00:00.000Z",
          allowlistedTools: [],
          recentErrors: [],
        },
      ],
    };

    const sanitized = sanitizeMcpStatusSnapshot(snapshot, {
      defaults: makeDefaults(),
      nowIso: () => "2026-12-21T00:00:00.000Z",
    });
    expect(validateMcpStatusResult(sanitized)).toEqual(sanitized);
    expect(sanitized.airGapped).toBe(true);
    expect(sanitized.localServer.allowlistedCapabilities).toEqual([
      "vault:read",
      "vault:write",
      "mcp:client",
    ]);
    expect(sanitized.localServer.allowlistedTools.map((t) => t.name)).toEqual([
      "kvcs_query_closure",
      "canvas_add_nodes",
    ]);
    expect(sanitized.connections.map((c) => c.id)).toEqual(["alpha", "zeta"]);
    expect(sanitized.connections[1]?.target).toBe(
      "https://mcp.example.com:8443",
    );
    expect(sanitized.connections[1]?.displayName).not.toContain(FAKE_API_KEY);
    expect(sanitized.connections[0]?.target).toBe("alpha-mcp");
    expect(sanitized.connections[0]?.displayName).toBe("Alpha");

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain(FAKE_API_KEY);
    expect(serialized).not.toContain(FAKE_GH_TOKEN);
    expect(serialized).not.toContain(FAKE_JWT);
    expect(serialized).not.toContain("/home/alice");
    expect(serialized).not.toContain("/opt/tools");
    expect(serialized).not.toContain("C:\\\\Users\\\\alice");
    expect(serialized).not.toContain("user:pass");
    expect(serialized).not.toContain("token=");
    expect(serialized).not.toContain("description");
    expect(serialized).not.toContain("inputSchema");
    expect(sanitized.recentErrors.length).toBeGreaterThan(0);
    expect(sanitized.recentErrors[0]?.summary).toContain("[REDACTED");
    expect(
      sanitized.recentErrors.some((e) => e.code === "CONNECTION_TIMEOUT"),
    ).toBe(true);

    const filtered = sanitizeMcpStatusSnapshot(snapshot, {
      defaults: makeDefaults(),
      filterServerId: "alpha",
      nowIso: () => "2026-12-21T00:00:00.000Z",
    });
    expect(filtered.connections.map((c) => c.id)).toEqual(["alpha"]);
    const missing = sanitizeMcpStatusSnapshot(snapshot, {
      defaults: makeDefaults(),
      filterServerId: "missing",
      nowIso: () => "2026-12-21T00:00:00.000Z",
    });
    expect(missing.connections).toEqual([]);

    // Oversized arrays are deterministically bounded.
    const manyConnections = Array.from(
      { length: MCP_STATUS_LIMITS.maxConnections + 5 },
      (_, index) => ({
        id: `server-${String(index).padStart(2, "0")}`,
        displayName: `Server ${index}`,
        transport: "custom" as const,
        status: "connected" as const,
        target: `mem://server-${index}`,
        capability: "mcp:client",
        attachedAt: "2026-12-21T00:00:00.000Z",
        allowlistedTools: [],
        recentErrors: [],
      }),
    );
    const manyErrors = Array.from(
      { length: MCP_STATUS_LIMITS.maxRecentErrors + 5 },
      (_, index) => ({
        source: "local-mcp" as const,
        code: "ERROR",
        summary: `Error ${index}`,
        occurredAt: "2026-12-21T00:00:00.000Z",
      }),
    );
    const bounded = sanitizeMcpStatusSnapshot(
      {
        localServer: {
          status: "running",
          allowlistedCapabilities: Array.from(
            { length: MCP_STATUS_LIMITS.maxCapabilitiesPerServer + 5 },
            (_, index) => `cap:${index}`,
          ),
          allowlistedTools: Array.from(
            { length: MCP_STATUS_LIMITS.maxToolsPerServer + 5 },
            (_, index) => ({ name: `tool_${index}` }),
          ),
          recentErrors: manyErrors,
        },
        connections: manyConnections,
        recentErrors: manyErrors,
      },
      {
        defaults: makeDefaults(),
        nowIso: () => "2026-12-21T00:00:00.000Z",
      },
    );
    expect(bounded.connections).toHaveLength(MCP_STATUS_LIMITS.maxConnections);
    expect(bounded.connectionsTruncated).toBe(true);
    expect(bounded.localServer.allowlistedCapabilities).toHaveLength(
      MCP_STATUS_LIMITS.maxCapabilitiesPerServer,
    );
    expect(bounded.localServer.allowlistedTools).toHaveLength(
      MCP_STATUS_LIMITS.maxToolsPerServer,
    );
    expect(bounded.recentErrors).toHaveLength(
      MCP_STATUS_LIMITS.maxRecentErrors,
    );
    expect(bounded.recentErrorsTruncated).toBe(true);
    expect(validateMcpStatusResult(bounded)).toEqual(bounded);

    // Malformed provider data fails closed to safe defaults without throwing.
    const malformed = sanitizeMcpStatusSnapshot(
      {
        generatedAt: "not-a-date",
        globalEnabled: "yes",
        airGapped: 1,
        localServer: {
          status: "compromised",
          transport: "carrier-pigeon",
          vaultId: "../escape",
          clientId: "/home/alice/bin",
          allowlistedCapabilities: "vault:read",
          allowlistedTools: "kvcs_query_closure",
          recentErrors: "secret",
        },
        connections: [
          {
            id: "valid-id",
            displayName: "Valid",
            transport: "remote",
            protocol: "sse",
            status: "mystery",
            target: "not a url",
            capability: "bad capability",
            attachedAt: "bad-time",
            allowlistedTools: [],
            recentErrors: [],
          },
        ],
      },
      {
        defaults: makeDefaults({ airGapped: true }),
        nowIso: () => "2026-12-21T00:00:00.000Z",
      },
    );
    expect(malformed.generatedAt).toBe("2026-12-21T00:00:00.000Z");
    expect(malformed.globalEnabled).toBe(true);
    expect(malformed.airGapped).toBe(true);
    expect(malformed.localServer.status).toBe("disabled");
    expect(malformed.localServer.transport).toBe("none");
    expect(malformed.localServer.vaultId).toBe("vault-main");
    expect(malformed.localServer.clientId).toBeUndefined();
    expect(malformed.localServer.allowlistedCapabilities).toEqual([]);
    expect(malformed.localServer.allowlistedTools).toEqual([]);
    expect(malformed.localServer.recentErrors).toEqual([]);
    expect(malformed.connections).toHaveLength(1);
    expect(malformed.connections[0]?.status).toBe("error");
    expect(malformed.connections[0]?.target).toBe("unavailable");
    expect(malformed.connections[0]?.capability).toBe("mcp:client");
    expect(malformed.connections[0]?.attachedAt).toBe(
      "2026-12-21T00:00:00.000Z",
    );
    expect(validateMcpStatusResult(malformed)).toEqual(malformed);
  });

  test("strict result validator rejects unredacted summaries, secrets, paths, unknown keys, and out-of-bounds payloads", () => {
    const valid = sanitizeMcpStatusSnapshot(
      {},
      {
        defaults: makeDefaults(),
        nowIso: () => "2026-12-21T00:00:00.000Z",
      },
    );
    expect(validateMcpStatusResult(valid)).toEqual(valid);

    const withError = (
      summary: string,
      target = "mem://alpha",
    ): McpStatusResult => ({
      ...valid,
      connections: [
        {
          id: "alpha",
          displayName: "Alpha",
          transport: "custom",
          status: "connected",
          target,
          capability: "mcp:client",
          attachedAt: "2026-12-21T00:00:00.000Z",
          allowlistedTools: [],
          recentErrors: [],
        },
      ],
      recentErrors: [
        {
          source: "mcp-client",
          code: "ERROR",
          summary,
        },
      ],
    });

    expect(() =>
      validateMcpStatusResult(withError(`leaked ${FAKE_API_KEY}`)),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult(withError("leaked /home/alice/secret.md")),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult(withError("safe summary", "/home/alice/bin/mcp")),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({ ...valid, unexpected: true }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({
        ...valid,
        localServer: { ...valid.localServer, status: "mystery" },
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({
        ...valid,
        generatedAt: "not-a-timestamp",
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({
        ...valid,
        connections: Array.from(
          { length: MCP_STATUS_LIMITS.maxConnections + 1 },
          () => valid.connections[0],
        ),
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({
        ...valid,
        connections: [
          {
            id: "alpha",
            displayName: "Alpha",
            transport: "stdio",
            protocol: "sse",
            status: "connected",
            target: "alpha-mcp",
            capability: "mcp:client",
            attachedAt: "2026-12-21T00:00:00.000Z",
            allowlistedTools: [],
            recentErrors: [],
          },
        ],
      }),
    ).toThrow(IpcProtocolError);
    expect(() =>
      validateMcpStatusResult({
        ...valid,
        recentErrors: [
          {
            source: "mcp-client",
            code: "error",
            summary: "lowercase code",
          },
        ],
      }),
    ).toThrow(IpcProtocolError);
  });

  test("main handler returns deterministic disabled/empty state and preload exposes typed method", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-21T00:00:00.000Z",
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createInMemoryIpcPair();
      const unregister = registerIpcHandlers(pair.ipcMain, host);
      expect(pair.handlers.has(IPC_CHANNELS.mcpStatus)).toBe(true);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      expect(Object.isFrozen(api)).toBe(true);
      expect(typeof api.getMcpStatus).toBe("function");

      const status = await api.getMcpStatus();
      expect(status).toEqual({
        generatedAt: "2026-12-21T00:00:00.000Z",
        globalEnabled: true,
        airGapped: false,
        localServer: {
          status: "disabled",
          enabled: false,
          transport: "none",
          readOnly: true,
          allowlistedCapabilities: [],
          allowlistedTools: [],
          recentErrors: [],
        },
        connections: [],
        connectionsTruncated: false,
        recentErrors: [],
        recentErrorsTruncated: false,
      });
      expect(await api.getMcpStatus({})).toEqual(status);
      expect(await api.getMcpStatus({ serverId: "docs-mcp" })).toEqual(status);
      expect(validateMcpStatusResult(status)).toEqual(status);

      await expectProtocolError(
        api.getMcpStatus({ serverId: "BAD ID" }),
        "INVALID_IDENTIFIER",
      );
      await expectProtocolError(
        api.getMcpStatus({ extra: true } as unknown as Parameters<
          typeof api.getMcpStatus
        >[0]),
        "INVALID_PAYLOAD",
      );
      unregister();
      expect(pair.handlers.size).toBe(0);
    } finally {
      host.dispose();
    }
  });

  test("main handler sanitizes provider telemetry, redacts failures, and rejects untrusted frames", async () => {
    const root = makeTempDir();
    const env = makeIsolatedEnv(root);
    let providerShouldThrow = false;
    const host = createKveriaMainHost({
      env,
      nowIso: () => "2026-12-21T02:00:00.000Z",
      watcherOptions: { enabled: false },
      mcpStatusProvider: () => {
        if (providerShouldThrow) {
          throw new Error(
            `Provider failed at /home/alice/secret with ${FAKE_API_KEY}`,
          );
        }
        return {
          globalEnabled: true,
          airGapped: false,
          localServer: {
            status: "running",
            enabled: true,
            transport: "stdio",
            clientId: "kveria-mcp-cli",
            readOnly: true,
            allowlistedCapabilities: ["vault:read"],
            allowlistedTools: [
              {
                name: "kvcs_query_closure",
                capability: "vault:read",
                readOnly: true,
              },
            ],
            recentErrors: [
              {
                source: "local-mcp",
                code: "CAPABILITY_DENIED",
                summary: `Denied ${FAKE_API_KEY} for /home/alice/vault/note.md`,
              },
            ],
          },
          connections: [
            {
              id: "docs",
              displayName: "Docs MCP",
              transport: "remote",
              protocol: "streamable-http",
              status: "connected",
              target: `https://user:pass@docs.example.com/mcp?key=${FAKE_GH_TOKEN}`,
              capability: "network:outbound",
              attachedAt: "2026-12-21T01:55:00.000Z",
              allowlistedTools: [
                {
                  name: "search_docs",
                  qualifiedName: "mcp__docs__search_docs",
                  capability: "mcp:client",
                },
              ],
              recentErrors: [],
            },
          ],
        };
      },
    });
    try {
      const pair = createInMemoryIpcPair();
      registerIpcHandlers(pair.ipcMain, host, {
        expectedRendererUrl: "app://kveria/index.html",
      });
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const status = await api.getMcpStatus();
      expect(validateMcpStatusResult(status)).toEqual(status);
      expect(status.localServer.status).toBe("running");
      expect(status.localServer.allowlistedCapabilities).toEqual([
        "vault:read",
      ]);
      expect(status.localServer.allowlistedTools[0]?.name).toBe(
        "kvcs_query_closure",
      );
      expect(status.connections).toHaveLength(1);
      expect(status.connections[0]?.target).toBe("https://docs.example.com");
      expect(status.connections[0]?.protocol).toBe("streamable-http");
      const serialized = JSON.stringify(status);
      expect(serialized).not.toContain(FAKE_API_KEY);
      expect(serialized).not.toContain(FAKE_GH_TOKEN);
      expect(serialized).not.toContain("/home/alice");
      expect(serialized).not.toContain("user:pass");

      const filtered = await api.getMcpStatus({ serverId: "docs" });
      expect(filtered.connections).toHaveLength(1);
      const missing = await api.getMcpStatus({ serverId: "other" });
      expect(missing.connections).toEqual([]);

      providerShouldThrow = true;
      const failed = await api.getMcpStatus();
      expect(failed.localServer.status).toBe("error");
      expect(failed.localServer.enabled).toBe(false);
      expect(failed.recentErrors[0]?.code).toBe("STATUS_PROVIDER_ERROR");
      expect(JSON.stringify(failed)).not.toContain(FAKE_API_KEY);
      expect(JSON.stringify(failed)).not.toContain("/home/alice");

      // Untrusted frames fail closed with CAPABILITY_DENIED before payload validation.
      const untrustedPair = createInMemoryIpcPair("https://evil.example/frame");
      registerIpcHandlers(untrustedPair.ipcMain, host, {
        expectedRendererUrl: "app://kveria/index.html",
      });
      const untrustedApi = createKveriaPreloadApi(untrustedPair.ipcRenderer);
      const denied = await expectProtocolError(
        untrustedApi.getMcpStatus(),
        "CAPABILITY_DENIED",
      );
      expect(denied.channel).toBe(IPC_CHANNELS.mcpStatus);

      const missingFramePair = createInMemoryIpcPair(null);
      registerIpcHandlers(missingFramePair.ipcMain, host, {
        expectedRendererUrl: "app://kveria/index.html",
      });
      const missingFrameApi = createKveriaPreloadApi(
        missingFramePair.ipcRenderer,
      );
      await expectProtocolError(
        missingFrameApi.getMcpStatus(),
        "CAPABILITY_DENIED",
      );

      // setMcpStatusProvider updates live telemetry and null restores defaults.
      host.setMcpStatusProvider(() => ({
        localServer: {
          status: "unavailable",
          enabled: false,
          transport: "none",
          readOnly: true,
          allowlistedCapabilities: [],
          allowlistedTools: [],
          recentErrors: [],
        },
        connections: [],
      }));
      const updated = await api.getMcpStatus();
      expect(updated.localServer.status).toBe("unavailable");
      host.setMcpStatusProvider(null);
      const reset = await api.getMcpStatus();
      expect(reset.localServer.status).toBe("disabled");
    } finally {
      host.dispose();
    }
  });
});
