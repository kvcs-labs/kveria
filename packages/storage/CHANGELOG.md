# @kveria/storage

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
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
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
