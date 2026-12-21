# @kveria/canvas

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
- 66b5475: Add the browser-safe `@kveria/canvas` package with the `.kvcanvas` document
  core, deterministic Ink strokes/history/export hooks, hybrid React Flow +
  VectoJS Canvas Panel, validated Vault persistence IPC, and workbench
  integration across tabs, splits, floating windows, explorer, ribbon, and
  command palette.
- dc4914a: Add capability-aware Canvas import/export adapters and fidelity warnings:
  lossless `.kvcanvas`, JSON Canvas `.canvas` import/export, sanitized Markdown
  outline, Mermaid `.mmd`/fence export, deterministic SVG and local Canvas2D PNG
  snapshots including Ink outlines, explicit unsupported/skipped node reporting,
  bounded validated Electron export/import IPC with path confinement and
  collision-safe saving, localized EN/zh-CN export/import dialogs, and adapter
  extension points (with PDF, script-free HTML snapshot, Excalidraw, and Draw.io
  adapters completed in v0.1.0).
- 6086de4: Add a typed, schema-validated Canvas Agent tool protocol shared by the
  Built-in Agent and external ACP agents over Kveria Local MCP:

  - read tools (`canvas_get`, `canvas_get_summary`, `canvas_list_nodes`,
    `canvas_get_selection`, `canvas_get_node_details`, `canvas_find_path`) with
    bounded pagination/filtering and explicit selection context only;
  - write tools (`canvas_add_nodes`, `canvas_update_node`, `canvas_add_edges`,
    `canvas_remove_nodes`, `canvas_remove_edges`, `canvas_group_nodes`,
    `canvas_auto_layout`, `canvas_from_evidence`, `canvas_export`,
    `canvas_annotate`, bounded `canvas_add_strokes`) requiring `vault:write` and
    inline host approval, committing single undoable `batch` commands through
    `CanvasCommandHistory` with structured error codes, EN/zh-CN approval
    summaries/previews, strict port/type/coordinate/argument bounds, safe
    Vault-relative references preserving `sourceRefId`/K-5 spans/visual anchors,
    and atomic Vault-confined persistence with `expectedSha256` conflict handling
    (rejecting traversal, symlink escapes, read-only sources and unsafe content);
  - Local MCP parity with shared canvas tool listings/schemas/trust metadata,
    ACL-scoped reads and fail-closed host-approval writes (`APPROVAL_REQUIRED`
    without an explicit approval callback; CLI/ACP injection remains read-only
    by default so direct MCP calls cannot self-approve);
  - Agent Chat explicit active-canvas/selection context chip, Canvas Panel "Ask
    Agent about selection" action, changed-node highlights, bounded Agent undo
    stack, localized approval previews/trust badges, and Playwright coverage.

- ac94bf6: Add the pluggable Canvas node extension SDK: typed browser-safe node registry
  and definition contract with versioning/migrations, export/Agent/port metadata,
  three renderer trust tiers (host-rendered declarative allowlist, bundled trusted
  React nodes, and sandboxed iframe UI renderers with capability-scoped
  postMessage RPC/timeouts/payload caps), validated `contributes.canvasNodes`
  manifest and lifecycle catalog support, and Playwright coverage for DOM
  isolation, sandboxed RPC allow/deny/timeout, CSP isolation, and unknown-node
  fallback.
- c06baeb: Add Canvas Actor/Entity interaction controls, built-in `control` node type,
  form-based actor inspector and world debug panel, plugin behavior async host
  resolution, `action.dispatch` sandbox bridge allowlist alignment, and
  deterministic actor simulation for single-frame/animated motion export.

### Patch Changes

- Updated dependencies
- Updated dependencies [6086de4]
- Updated dependencies [9a6bdc8]
  - @kveria/canvas-surface@0.1.0
  - @kveria/core@0.1.0
