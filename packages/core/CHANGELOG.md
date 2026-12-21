# @kveria/core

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
