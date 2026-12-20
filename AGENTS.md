# Kveria Monorepo Agent Guide

## Scope and Architecture

- Repository: <https://github.com/kvcs-labs/kveria> (private `v0.0.1` incubation).
- Consumes `@kvcs/core` (WASM) from <https://github.com/kvcs-labs/kvcs> one-way. Never import domain/product logic back into `kvcs`.
- Companion repositories:
  - Docs: <https://github.com/kvcs-labs/kveria-docs>
  - Plugin Registry: <https://github.com/kvcs-labs/kveria-plugins>
  - Packaging & CD: <https://github.com/kvcs-labs/kveria-packaging>
  - Website: <https://github.com/kvcs-labs/kveria-website>

## Workspace Packages

- `packages/core` (`@kveria/core`): XDG-first path resolution, `en`/`zh-CN` i18n, Vault manifest & session state, contextual `(chord, when)` keybindings, Bitty 4-gate permission lattice, Wheel-TS Three-Zone prefix-cache compiler, QCCE + `D-RR` retrieval pipeline.
- `packages/ebook-parser` (`@kveria/ebook-parser`): Node-oriented bounded EPUB/MOBI/AZW3/AZW parser shared by the Electron host.
- `packages/canvas-surface` (`@kveria/canvas-surface`): Shared VectoJS scene host, viewport, theme, layers and test hooks for canvas surfaces.
- `packages/vault-graph` (`@kveria/vault-graph`): Pure VectoJS Vault Graph Panel and force layout.
- `packages/canvas` (`@kveria/canvas`): Browser-safe `.kvcanvas` document core, typed Canvas node registry/migrations/export contracts, validated Canvas Agent tool protocol (read tools + approval-gated undoable write/annotation/export tools, strict schema/path/type/port confinement, localized approval summaries, bounded selection context), capability-aware Canvas import/export adapters (`.kvcanvas`, JSON Canvas, Markdown, Mermaid, SVG, PNG) with fidelity warnings, motion timeline/generator DSL + browser-safe deterministic Canvas Actor/Entity world (validated actor/world extension contracts, closed declarative actions, bounded behavior DSL, runtime overrides/events/effects/replay and `action.dispatch` sandbox bridge capability, node actor controls, actor inspector/debug panel and actor-aware export simulation), generic linked/snapshot Canvas projection metadata (`extensions["kveria.linkedView"]`, `CANVAS_LINKED_VIEW_LIMITS`, deterministic stale/missing/tampered/unavailable evaluators, explicit refresh/snapshot panel hooks), hybrid React Flow + VectoJS Canvas Panel with trusted/declarative/sandboxed node renderers, browser-safe plugin `contributes.canvasNodes` adapter/registry composition (`createCanvasNodeDefinitionFromPluginContribution`/`createCanvasNodeRegistryFromPluginContributions`, deterministic conflict diagnostics, no global-singleton mutation), desktop workbench active-catalog wiring for normal/projected/linked Canvas Panels (hot disable unknown-node fallback, capability/SourceRef-confined sandbox host and pinned renderer asset loading), Ink tools, and persistence hooks. Built-in Agent receives host-injected tools with `[Vault-Confined MCP Tool]` approval cards; external ACP agents receive the same protocol over Kveria Local MCP (default read-only; canvas writes require explicit host approval and cannot self-approve).
- `packages/workflow` (`@kveria/workflow`): Browser-safe `.kvflow` document schema/migrations/registry, core workflow node pack v1 with typed config schemas and host adapters, deterministic history commands, compact authoring DSL compiler, offline starter templates, connection validation/auto-layout, headless execution engine, durable XDG-state SQLite runtime with input/output trace previews, `@kveria/workflow/ui` React Flow authoring panel, Vault `.kvflow` catalog + workflow tool service shared by Built-in Agent/Local MCP/CLI (schema-derived variable inputs, budgets, approval gates, bounded draft/repair/save, traces/artifacts/cost, cancel), and live host adapters wired through Agent/LLM/Vault/Canvas/MCP/plugin services.
- `packages/host-services` (`@kveria/host-services`): Electron-light host services (XDG persistence, credential vault, scoped fetch) decoupled from `apps/desktop/electron`.
- `packages/plugin-sdk` (`@kveria/plugin-sdk`): Plugin manifest contracts (including validated `contributes.canvasNodes`, `contributes.workflowNodes`, `contributes.motionNodes`, `panelKind: "canvas-projection"` file viewers with bounded `projection` RPC descriptors, and safe token-only `contributes.themes` desktop appearance themes requiring the canonical `ui:theme` capability and strict color/contrast/bounds validation), capability bitmasks, sandboxed Custom Provider template (`ctx.fetch` proxy, `AbortSignal`, normalized usage), format/magic-byte ingestor interfaces, sandboxed workflow node-pack contracts (typed ports, config defaults, capability/approval requirements, bounded JSON-RPC executor, UI trust tiers, triggers), and sandboxed Canvas motion/generator/behavior node contracts (`role`, config schema, bounded executor limits/timeouts/concurrency/rate, export/agent metadata), and token-only theme compilation to existing host CSS variables with no raw CSS/selectors/DOM/script injection.
- `packages/cli` (`@kveria/cli` / `kveria`): Lightweight headless CLI for reads, diagnostics, permission explanation, keybinding conflict detection, agent automation, and `workflow list|validate|run|status|cancel` structured JSON automation with the same capability/budget/approval/error boundaries (no desktop GUI or daemon baggage).
- `apps/desktop` (`@kveria/desktop`): Electron shell + React 19 + Dockview + Tailwind CSS v4 onboarding wizard and multi-Vault workbench built to `modern-web-guidance` standards.

## Mandatory Rules

1. **English & Google JS/TS Style Guide**: All code, identifiers, JSDoc comments, Markdown, commits, Issues, and PRs are English (`zh-CN` copy resides strictly in explicit i18n dictionaries). Every exported type, interface, class, constant, and function requires complete JSDoc.
2. **Zero Hardcoded Host Paths or Secrets**: Use `$KVERIA_*` / `$XDG_*` variables and GitHub URLs. Never commit personal paths, usernames, or API keys.
3. **Pure Bun Gates (`just check` & `just codeql`)**: Format (`bun fmt`), type-check (`bun check`), lint (`bun lint`), test (`bun test`), CI lint (`actionlint`), and local CodeQL (`just codeql`).
4. **Modern Web Guidance**: Consult local `modern-web-guidance` before adding or changing HTML/CSS/client UI code.
5. **CarryCtx Workflow**: Task prefix `KVR`, Milestone `v0.0.1`, dedicated branch & worktree per task, independent review before squash merge.
