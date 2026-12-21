# @kveria/desktop

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
- 9a6bdc8: Add safe token-only plugin desktop theme contributions (`contributes.themes` /
  `extensions.themes`) and desktop appearance integration:

  - canonical `ui:theme` capability in SDK bitmasks, manifest validation,
    `.kvpkg` parsing/verification, lifecycle policy/effective grants, and profile
    consent; active themes are exposed only when actively granted `allow` and
    disappear immediately on revoke, disable, uninstall, Vault narrowing, or
    incompatible upgrade;
  - closed semantic token schema (surfaces/text/borders/accent/status/effects/
    scale/font allowlist/motion scale + optional editor syntax), strict bounded
    hex/rgb/rgba/oklch parser, WCAG contrast checks, limits, rejection of raw
    CSS/selectors/URLs/`var()`/expressions/HTML/scripts/external fonts, and
    deterministic compilation to existing host CSS custom properties;
  - host parity parser, validated IPC catalog, `PluginThemeRegistry`, Profile
    `appearance.themeId` persistence (`plugin:<pluginId>:<themeId>`), Settings ->
    Appearance plugin theme picker with swatches/source badges, live application,
    reduced-motion support, built-in fallback with localized EN/zh-CN warnings,
    and unit/Playwright coverage.

- 48c249f: Register `kveria:mcp:status` (`IPC_CHANNELS.mcpStatus`) end-to-end for Local MCP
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

### Patch Changes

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
- Updated dependencies [48c249f]
  - @kveria/agent@0.1.0
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
  - @kveria/desktop-ipc@0.1.0
  - @kveria/ebook-parser@0.1.0
  - @kveria/editor@0.1.0
  - @kveria/host-services@0.1.0
  - @kveria/panel-wm@0.1.0
  - @kveria/plugin-host@0.1.0
  - @kveria/plugin-sdk@0.1.0
  - @kveria/reader@0.1.0
  - @kveria/retrieval@0.1.0
  - @kveria/storage@0.1.0
  - @kveria/terminal@0.1.0
  - @kveria/vault-graph@0.1.0
  - @kveria/workbench-state@0.1.0
  - @kveria/workbench-ui@0.1.0
  - @kveria/workflow@0.1.0
