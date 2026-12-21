# @kveria/desktop-ipc

Canonical Electron IPC channel constants, request/response contracts, schema
validators, and main-process boundary helpers shared between the Kveria
preload bridge (`apps/desktop/electron/preload.ts`) and main host
(`apps/desktop/electron/main.ts`).

## `kveria:mcp:status`

`IPC_CHANNELS.mcpStatus` (`"kveria:mcp:status"`) is the typed, frozen-preload
telemetry channel for the Kveria Local MCP server and `/mcp` client
connections. It adds one invoke channel to the 94-channel baseline alongside the seven
workflow-trigger channels (102 total) and is rendered in **Settings ->
Hardware & Diagnostics -> MCP & Agent Diagnostics**.

- **Request (`McpStatusRequest`)**: `undefined`, `{}`, or `{ serverId? }`
  where `serverId` matches `^[a-z0-9][a-z0-9._-]{0,63}$`. Unknown keys,
  non-plain objects, prototype-pollution keys, and malformed identifiers fail
  closed with `IpcProtocolError` (`INVALID_PAYLOAD`, `INVALID_IDENTIFIER`, or
  `PROTOTYPE_POLLUTION_REJECTED`).
- **Response (`McpStatusResult`)**: `generatedAt`, `globalEnabled`,
  `airGapped`, `localServer` (`status`, `enabled`, `transport`, optional
  `vaultId`/`clientId`, `readOnly`, `allowlistedCapabilities`,
  `allowlistedTools`, `recentErrors`), sorted `connections` (`id`,
  `displayName`, `transport`, optional remote `protocol`, `status`, sanitized
  `target`, `capability`, `attachedAt`, `allowlistedTools`, `recentErrors`),
  truncation flags, and aggregated `recentErrors`.
- **Bounds (`MCP_STATUS_LIMITS`)**: at most 32 connections, 128 tools per
  server, 64 capabilities per server, 16 recent errors, 256-character targets,
  and 240-character error summaries.
- **K-10 redaction**: `sanitizeMcpStatusSnapshot` bounds and scrubs provider
  telemetry before IPC transport. Error summaries are redacted through
  `redactSecretsAndPaths` (API keys, bearer/JWT tokens, PEM blocks, URL
  userinfo, host filesystem paths) and stripped to single-line bounded text.
  Remote targets reduce to a credential-free `http(s)://host[:port]` origin;
  stdio targets reduce to the executable basename; tool descriptions, JSON
  schemas, server instructions, source text, prompts, and credentials are
  never included. `validateMcpStatusResult` rejects unredacted secrets or
  host paths before a response crosses the preload boundary.
- **Host wiring**: `createKveriaMainHost({ mcpStatusProvider })` or
  `host.setMcpStatusProvider(provider)` supplies live Local MCP and `/mcp`
  snapshots. Without a provider the host returns a deterministic disabled
  Local MCP state and an empty connection list derived from the active profile
  and Vault. Provider failures collapse to a bounded
  `STATUS_PROVIDER_ERROR` summary without echoing raw error text.
- **Security**: `registerIpcHandlers` rejects invokes from untrusted or missing
  `senderFrame` URLs with `CAPABILITY_DENIED` before payload validation, matching
  every other channel.
