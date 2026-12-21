---
"@kveria/desktop-ipc": minor
"@kveria/workbench-state": minor
"@kveria/workbench-ui": minor
"@kveria/desktop": minor
---

Register `kveria:mcp:status` (`IPC_CHANNELS.mcpStatus`) end-to-end for Local MCP
server and `/mcp` client connection telemetry:

- typed `McpStatusRequest` / `McpStatusResult` contracts, closed-key validation,
  deterministic disabled/empty defaults, hard array/string bounds, and K-10
  redaction (`sanitizeMcpStatusSnapshot` / `validateMcpStatusResult`) in
  `@kveria/desktop-ipc`;
- main-process handler with injectable `mcpStatusProvider` (plus
  `setMcpStatusProvider`), provider-failure redaction, and consistent
  untrusted-frame `CAPABILITY_DENIED` enforcement;
- frozen preload `getMcpStatus()` bridge method and renderer client types;
- localized `en`/`zh-CN` MCP & Agent Diagnostics panel in Settings -> Hardware &
  Diagnostics with refresh, disabled, empty, error, and unavailable states;
- schema, handler, preload, and renderer tests covering valid telemetry,
  bounds/redaction, malformed payloads, and untrusted-frame rejection.
