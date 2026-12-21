# @kveria/mcp

Kveria Local MCP server (`@modelcontextprotocol/sdk`) exposing Vault, KVCS,
Canvas, and Workflow tools under SourceRef ACL, horizon, capability-lattice,
and fail-closed host-approval boundaries, plus the capability-gated `/mcp`
client manager for external stdio/remote MCP servers.

## Status telemetry

The desktop renderer observes Local MCP server state and `/mcp` client
connections through the `kveria:mcp:status` IPC channel defined in
`@kveria/desktop-ipc`:

- **Local MCP server**: lifecycle state (`disabled`, `running`, `error`,
  `unavailable`), enabled flag, `stdio`/`none` transport, optional active Vault
  and client identifiers, read-only posture, allowlisted capabilities, and
  allowlisted tool names (no descriptions, JSON schemas, instructions, or
  source text).
- **`/mcp` client connections**: bounded, id-sorted snapshots with id, display
  name, transport (`stdio`, `remote`, `custom`), optional remote protocol
  (`streamable-http`, `sse`), connection status, sanitized target (command
  basename or credential-free endpoint origin), required capability, attach
  timestamp, allowlisted tool names, and redacted recent errors.
- **K-10 redaction**: all error summaries and targets pass through
  `@kveria/storage`'s `redactSecretsAndPaths`; raw prompts, source text,
  credentials, filesystem paths, and tool schemas never cross IPC. Responses
  are bounded to 32 connections, 128 tools per server, 64 capabilities per
  server, and 16 recent errors.

The Electron main host accepts an injectable `mcpStatusProvider` (or
`setMcpStatusProvider`) that returns a `McpStatusSnapshot`; the host sanitizes
and validates it with `sanitizeMcpStatusSnapshot` / `validateMcpStatusResult`.
Without a provider the host reports a deterministic disabled/empty state.
Settings -> Hardware & Diagnostics renders the localized `en`/`zh-CN` MCP &
Agent Diagnostics panel with refresh, disabled, empty, error, and unavailable
states.
