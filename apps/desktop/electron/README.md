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

## Remains Electron- or IPC-bound

- `entry.ts`, `preload-entry.ts`, `preload.ts`, `index.ts`: Electron app
  bootstrap, `protocol.registerSchemesAsPrivileged`, preload bridge, and exports.
- `main.ts`: `BrowserWindow` lifecycle, Electron `app`/`dialog`/`safeStorage`/
  `session` adapters, IPC handler registration, and native `node-pty` staging.
- `ipc-protocol.ts`, `ipc-channels.ts`, `agent-session-runner.ts`: IPC channel
  constants, request/response schema validation, and channel-bound error mapping.
  Moving IPC protocol/channels is tracked separately, so these stay in desktop.
- `protocols/media-protocol.ts`, `protocols/kvpkg-association.ts`: Electron
  custom scheme handlers, `IpcProtocolError` mapping, `will-navigate`/open-file
  association callbacks; extraction is deferred until IPC and Electron protocol
  registration are separated.
- `pty/`: `node-pty` lifecycle coupled to IPC request validation, channel
  errors, and Electron native-addon staging (`scripts/node-pty-runtime.ts`).
- `security.ts`, `gpu-config.ts`: Electron renderer sandbox `webPreferences`/CSP
  invariants and `app.commandLine` GPU switch injection applied before
  `whenReady()`.
