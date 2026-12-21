# @kveria/vault-graph

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.

### Patch Changes

- 66b5475: Add the browser-safe `@kveria/canvas` package with the `.kvcanvas` document
  core, deterministic Ink strokes/history/export hooks, hybrid React Flow +
  VectoJS Canvas Panel, validated Vault persistence IPC, and workbench
  integration across tabs, splits, floating windows, explorer, ribbon, and
  command palette.
- 62209d6: Add the browser-safe `@kveria/workflow` `.kvflow` v1 document contract
  (strict validation, migrations, typed ports/cycles, versioned node registry,
  built-in control primitives, headless engine) and durable XDG-state SQLite
  runtime with bounded concurrency, retries, cancellation, pause/checkpoint and
  failed-node resume, deterministic caching/invalidation, content-addressed
  artifacts, K-10 redaction, retention pruning, validated Electron IPC/preload
  streaming, Vault persistence, and `.kvflow` workflow file-kind recognition.
- Updated dependencies
- Updated dependencies [66b5475]
- Updated dependencies [dc4914a]
- Updated dependencies [6086de4]
- Updated dependencies [ac94bf6]
- Updated dependencies [c06baeb]
- Updated dependencies [9a6bdc8]
  - @kveria/canvas-surface@0.1.0
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
