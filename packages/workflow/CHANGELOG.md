# @kveria/workflow

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
- 62209d6: Add the browser-safe `@kveria/workflow` `.kvflow` v1 document contract
  (strict validation, migrations, typed ports/cycles, versioned node registry,
  built-in control primitives, headless engine) and durable XDG-state SQLite
  runtime with bounded concurrency, retries, cancellation, pause/checkpoint and
  failed-node resume, deterministic caching/invalidation, content-addressed
  artifacts, K-10 redaction, retention pruning, validated Electron IPC/preload
  streaming, Vault persistence, and `.kvflow` workflow file-kind recognition.
- 541df94: Add the React Flow workflow authoring surface with node palette, typed port
  connection validation, schema-driven inspector, variables/runPolicy editors,
  run controls, debug/trace panel with input/output previews, canonical command
  history, compact kvflow DSL compiler and preview/import, offline starter
  templates, core workflow node pack v1 with capability/approval-gated host
  executors, `.kvflow` workbench-state persistence/conflict/run streaming,
  workflow panel kind across tabs/splits/floating windows, ribbon/command palette
  integration, and run-list IPC.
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

- Updated dependencies
- Updated dependencies [66b5475]
- Updated dependencies [dc4914a]
- Updated dependencies [6086de4]
- Updated dependencies [ac94bf6]
- Updated dependencies [62209d6]
- Updated dependencies [c06baeb]
- Updated dependencies [9a6bdc8]
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
  - @kveria/storage@0.1.0
