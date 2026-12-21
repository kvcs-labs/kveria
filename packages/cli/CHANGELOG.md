# @kveria/cli

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
- 016032b: Expose `.kvflow` workflows as first-class Built-in Agent, Local MCP, and CLI
  tools and add the sandboxed plugin workflow node-pack SDK:

  - Shared Vault workflow catalog + tool service with schema-derived variable
    inputs, read-only list/validate, capability and budget clamping, inline
    approval-gated side effects, bounded draft/repair/save authoring, conflict
    checks, redacted trace/artifact/cost inspection, polling/streaming contract,
    and cooperative cancellation.
  - Live Electron Main/CLI workflow node execution host adapters reusing
    AgentSessionRunner (built-in/ACP), provider bindings/credential scoped fetch,
    Vault/QCCE/Canvas host APIs, and MCP/plugin boundaries with fail-closed
    localized errors.
  - Kveria Local MCP workflow tools (`workflow_list`, `workflow_validate`,
    `workflow_run`, `workflow_get_run`, `workflow_cancel`) with ACL-derived
    capabilities, SourceRef confinement, budget caps, and fail-closed host
    approval; CLI `kveria workflow list|validate|run|status|cancel` JSON parity.
  - `contributes.workflowNodes` plugin SDK/manifest validation, `.kvpkg`/registry
    parity, deterministic registry merge, and isolated `PluginWorkflowNodeExecutorBridge`
    with payload/call/concurrency/timeout/cancel guards and hot teardown.

### Patch Changes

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

- Updated dependencies
- Updated dependencies [66b5475]
- Updated dependencies [dc4914a]
- Updated dependencies [6086de4]
- Updated dependencies [ac94bf6]
- Updated dependencies [62209d6]
- Updated dependencies [541df94]
- Updated dependencies [016032b]
- Updated dependencies [c06baeb]
- Updated dependencies [9a6bdc8]
  - @kveria/agent@0.1.0
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
  - @kveria/mcp@0.1.0
  - @kveria/plugin-host@0.1.0
  - @kveria/plugin-sdk@0.1.0
  - @kveria/retrieval@0.1.0
  - @kveria/storage@0.1.0
  - @kveria/workflow@0.1.0
