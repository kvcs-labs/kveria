# @kveria/panel-wm

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.

### Patch Changes

- 66b5475: Add the browser-safe `@kveria/canvas` package with the `.kvcanvas` document
  core, deterministic Ink strokes/history/export hooks, hybrid React Flow +
  VectoJS Canvas Panel, validated Vault persistence IPC, and workbench
  integration across tabs, splits, floating windows, explorer, ribbon, and
  command palette.
- 541df94: Add the React Flow workflow authoring surface with node palette, typed port
  connection validation, schema-driven inspector, variables/runPolicy editors,
  run controls, debug/trace panel with input/output previews, canonical command
  history, compact kvflow DSL compiler and preview/import, offline starter
  templates, core workflow node pack v1 with capability/approval-gated host
  executors, `.kvflow` workbench-state persistence/conflict/run streaming,
  workflow panel kind across tabs/splits/floating windows, ribbon/command palette
  integration, and run-list IPC.
