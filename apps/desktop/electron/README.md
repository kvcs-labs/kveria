# Desktop Electron Host Boundary

`apps/desktop/electron` contains only the Electron-coupled shell, IPC wiring, and
bootstrap code. Reusable host logic lives in workspace packages so CLI, tests,
and future hosts can consume it without Electron:

- `@kveria/ebook-parser` (`packages/ebook-parser`): bounded EPUB/MOBI/AZW3/AZW
  parsing with `rebook` and `@xmldom/xmldom`, sharing normalized `EbookDocument`
  types from `@kveria/reader`. Fails closed on DRM, corrupt, oversized, and
  over-limit inputs without changing parser or error-code contracts.
- `@kveria/host-services` (`packages/host-services`): XDG profile/Vault
  persistence (`createXdgPersistenceStore`, atomic writes, JSONC parsing),
  encrypted credential vault, and SSRF-safe enterprise scoped-fetch transport.
- `@kveria/desktop-ipc` (`packages/desktop-ipc`): canonical IPC channel
  constants (`@kveria/desktop-ipc/channels` for the lightweight preload
  subpath), request/response contracts, and payload validators shared with
  `@kveria/host-services` types and outbound-host classification, including
  validated `.kvflow` Vault persistence and workflow runtime channels/events and
  the bounded, K-10 redacted `kveria:mcp:status` telemetry channel for Local
  MCP and `/mcp` connections.
- `@kveria/workflow` (`packages/workflow`): `.kvflow` validation/migration core,
  core node pack, durable headless runtime orchestrated from Electron main, and
  validated streamed events/run listing over IPC.

## Remains Electron- or IPC-bound

- `entry.ts`, `preload-entry.ts`, `preload.ts`, `index.ts`: Electron app
  bootstrap, `protocol.registerSchemesAsPrivileged`, preload bridge, and exports.
- `main.ts`: `BrowserWindow` lifecycle, Electron `app`/`dialog`/`safeStorage`/
  `session` adapters, IPC handler registration, injectable `mcpStatusProvider`
  telemetry wiring for `kveria:mcp:status`, and native `node-pty` staging.
- `agent-session-runner.ts`: Electron host wiring for channel-bound agent
  session execution and K-10 stream redaction.
- `protocols/media-protocol.ts`, `protocols/plugin-asset-protocol.ts`,
  `protocols/kvpkg-association.ts`: Electron custom scheme handlers
  (`kveria-media://` scoped Vault media, `kveria-plugin-asset://` verified
  sandboxed plugin Canvas renderer assets with scheme-scoped strict CSP),
  `IpcProtocolError` mapping, `will-navigate`/open-file association callbacks;
  extraction is deferred until IPC and Electron protocol registration are
  separated.
- `pty/`: `node-pty` lifecycle coupled to IPC request validation, channel
  errors, and Electron native-addon staging (`scripts/node-pty-runtime.ts`).
- `security.ts`, `gpu-config.ts`: Electron renderer sandbox `webPreferences`/CSP
  invariants and `app.commandLine` GPU switch injection applied before
  `whenReady()`.
