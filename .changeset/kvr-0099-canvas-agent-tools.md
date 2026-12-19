---
"@kveria/canvas": minor
"@kveria/storage": minor
"@kveria/agent": minor
"@kveria/mcp": minor
"@kveria/cli": patch
"@kveria/core": minor
"@kveria/desktop-ipc": minor
"@kveria/workbench-state": minor
"@kveria/workbench-ui": patch
"@kveria/desktop": patch
---

Add a typed, schema-validated Canvas Agent tool protocol shared by the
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
