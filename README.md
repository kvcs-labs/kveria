# Kveria

> **Status (`v0.0.1` incubation):** Private pre-release monorepo under [KVCS Labs](https://github.com/kvcs-labs). Kveria is free, non-commercial open-source software with identical core capabilities for individuals and organizations—no paywalled Enterprise Edition. Core workbench packages are licensed under [`GPL-3.0-or-later`](LICENSE) with an explicit [GPL-3.0 Section 7 Plugin Interface Exception](LICENSE-PLUGIN-EXCEPTION.md), and [`@kveria/plugin-sdk`](packages/plugin-sdk/LICENSE) is licensed under `Apache-2.0`, allowing open-source and closed-source plugins (sandboxed JS/TS, WASM/WASI modules, offline `.kvpkg` archives, external sidecars, and remote MCP/ACP/RPC backends) to integrate cleanly.

**Kveria** is a local-first, extensible Electron + CLI AI knowledge workbench built on:

- **KVCS + QCCE** (<https://github.com/kvcs-labs/kvcs>): Append-only commit DAG, SHA-256 evidence-span grounding (`K-5`), temporal/reveal horizon isolation (`K-7`), Doyle TMS cascading invalidation, and hub-free `QCCE` retrieval with round-robin document diversity (`D-RR`).
- **Wheel Three-Zone Prompt Compiler**: Byte-stable Zone 1 system prefix with append-only tail deltas for hot-reloaded skills, MCP tools, `AGENTS.md` edits, and source checkboxes.
- **Bitty Capability Sandbox**: Deny-by-default 4-gate / 6-layer permission lattice, hard filesystem ceiling blocking sensitive directories (`~/.ssh`, keyrings, raw ledger files), and SHA-256 manifest pinning.

## Monorepo Layout

- `packages/core` (`@kveria/core`): Runtime-agnostic core services (paths, i18n, Vault/Profile state, keybinding conflict detection, security lattice, Three-Zone compiler, QCCE retrieval, shared Graph/Canvas/Ink configuration).
- `packages/canvas-surface` (`@kveria/canvas-surface`): Shared VectoJS (`@vectojs/core`) scene host, CanvasViewport, ThemeAdapter, layers, accessibility/test hooks, background/snapshot helpers.
- `packages/vault-graph` (`@kveria/vault-graph`): Vault Graph Panel on pure VectoJS core and deterministic force layout.
- `packages/canvas` (`@kveria/canvas`): Browser-safe `.kvcanvas` document core (validation, migrations, schema v2 motion timelines/generator DSL/evaluator, Ink outline/history/export hooks, typed pluggable node registry and deterministic node migrations, typed schema-validated Canvas Agent tool protocol including bounded timeline read/keyframe/generator bake tools with undoable commands, localized approval summaries and strict path/type/port confinement) plus deterministic Canvas Actor/Entity world controls/inspector and actor-aware motion export, capability-aware `.kvcanvas` / JSON Canvas / Markdown / Mermaid / sanitized SVG / animated SVG / local PNG / deterministic PDF / script-free HTML snapshot / Excalidraw / Draw.io / WebM video import-export adapters with fidelity warnings, the hybrid React Flow + VectoJS Canvas Panel, three-tier declarative/trusted/sandboxed node renderers with scoped iframe RPC bridge (including actor `action.dispatch` controls and the `kveria-plugin-asset://` strict-CSP asset scheme), Ink tools, and Vault persistence helpers. The same Canvas Agent protocol is exposed to the Built-in Agent (host-injected with inline approval cards and previews) and to external ACP agents through Kveria Local MCP (ACL-scoped reads and fail-closed host-approval writes).
- `packages/workflow` (`@kveria/workflow`): Browser-safe `.kvflow` document contract, core workflow node pack v1 (control/AI/data/vault/Canvas motion generation + SVG rendering/plugin/MCP/export schemas and host-adapter executors), deterministic command history, compact `kvflow` DSL compiler, offline templates, connection validation/auto-layout, headless engine, durable XDG-state SQLite runtime with persisted run history and durable local workflow triggers (`schedule` cron/interval with explicit timezone + catch-up policy, SourceRef-confined debounced `file-watch`, authenticated loopback `webhook` with bounded bodies/idempotency/rate limits, pause/resume/delete/cancel-runs lifecycle, dedup event history), React Flow authoring UI (`@kveria/workflow/ui`) including trigger status/config controls, and shared workflow tool surfaces for Built-in Agent (`workflow_list`/`workflow_validate`/`workflow_run`/`workflow_get_run`/`workflow_cancel`/bounded `workflow_draft`/`workflow_repair`/`workflow_save`/`workflow_trigger_*`), Local MCP, and CLI (`workflow triggers list|create|events|pause|resume|delete|cancel-runs`) with schema-derived variable inputs, clamped budgets, approval gates, redacted traces, conflict-checked persistence, and live Electron/CLI host adapters.
- `packages/ebook-parser` (`@kveria/ebook-parser`): Node-oriented EPUB, MOBI, AZW3, and AZW parser preserving bounded DRM/corrupt/oversize error contracts for the Electron host.
- `packages/host-services` (`@kveria/host-services`): Electron-light host services for XDG profile/Vault persistence, credential vaults, and SSRF-safe scoped provider fetch.
- `packages/plugin-sdk` (`@kveria/plugin-sdk`): Extension SDK, capability bitmasks, sandboxed Custom Provider contract, magic-byte format disambiguators, validated `contributes.canvasNodes` Canvas node definitions, and validated `contributes.workflowNodes` sandboxed workflow node-pack definitions with typed ports, config schema/defaults, capability/approval requirements, bounded JSON-RPC executor descriptors, UI trust tiers, and trigger lanes (`manual`/`agent`/`mcp`/`cli`, plus approval- and capability-gated `schedule`/`file-watch`/`webhook`), plus validated `contributes.motionNodes` sandboxed Canvas motion/generator/behavior node contracts (roles, config schema fields, bounded executor limits, export/agent metadata), and safe token-only `contributes.themes` desktop appearance themes (`ui:theme`, strict color/contrast/limits validation, compiled to existing host CSS variables; no raw CSS/scripts/URLs/external fonts).
- `packages/agent` (`@kveria/agent`): Built-in session runner/provider bindings/approvals/streaming/tool loop, host-injected Canvas + workflow Agent tools, ACP client/session integration, live workflow node execution host adapters, skills, and trust boundaries.
- `packages/mcp` (`@kveria/mcp`): Kveria Local MCP server (KVCS/Vault/Canvas/Workflow tools) with SourceRef ACL/horizon confinement, fail-closed host approval boundaries, and external `/mcp` client manager with bounded, K-10 redacted status telemetry exposed to the desktop via `kveria:mcp:status`.
- `packages/cli` (`@kveria/cli`): Headless `kveria` CLI for Vault/query/plugin/MCP/Agent/workflow list/validate/run/status/cancel and `workflow triggers list|create|events|pause|resume|delete|cancel-runs` automation with structured JSON output.

- `packages/cli` (`@kveria/cli`): Headless CLI entry point.
- `apps/desktop` (`@kveria/desktop`): Electron + React 19 UI with `en` / `zh-CN` first-launch onboarding, `light-dark()` scoped themes, and multi-Vault switching.

## Quickstart (Development)

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 bun install
just check
just codeql
```

Run `just hooks-install` to enable Lefthook `pre-commit` (`bun fmt --check`, `bun lint --staged`) and `commit-msg` checks.
