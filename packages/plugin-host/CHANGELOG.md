# @kveria/plugin-host

## 0.1.0

### Minor Changes

- Formal v0.1.0 release of the Kveria workbench packages: Canvas `.kvcanvas` documents, motion timeline/generator DSL, actor/entity world, Agent tool protocol, plugin node SDK, and PDF/HTML snapshot/Excalidraw/Draw.io/video export adapters; Workflow `.kvflow` runtime, authoring UI, durable schedule/file-watch/webhook triggers, and shared Agent/Local MCP/CLI tool surfaces; Local MCP server and `/mcp` client telemetry via `kveria:mcp:status`; plugin themes, plugin canvas projections, and the CSP-safe `kveria-plugin-asset://` sandbox asset scheme; and the Electron workbench, CLI, and agent integration.
- ac94bf6: Add the pluggable Canvas node extension SDK: typed browser-safe node registry
  and definition contract with versioning/migrations, export/Agent/port metadata,
  three renderer trust tiers (host-rendered declarative allowlist, bundled trusted
  React nodes, and sandboxed iframe UI renderers with capability-scoped
  postMessage RPC/timeouts/payload caps), validated `contributes.canvasNodes`
  manifest and lifecycle catalog support, and Playwright coverage for DOM
  isolation, sandboxed RPC allow/deny/timeout, CSP isolation, and unknown-node
  fallback.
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

### Patch Changes

- c06baeb: Add Canvas Actor/Entity interaction controls, built-in `control` node type,
  form-based actor inspector and world debug panel, plugin behavior async host
  resolution, `action.dispatch` sandbox bridge allowlist alignment, and
  deterministic actor simulation for single-frame/animated motion export.
- Updated dependencies
- Updated dependencies [66b5475]
- Updated dependencies [dc4914a]
- Updated dependencies [6086de4]
- Updated dependencies [ac94bf6]
- Updated dependencies [c06baeb]
- Updated dependencies [9a6bdc8]
  - @kveria/canvas@0.1.0
  - @kveria/core@0.1.0
