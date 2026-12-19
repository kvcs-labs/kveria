# `@kveria/workbench-state`

Portable Zustand workbench state for Kveria desktop UI and tests.

## Boundary

- This package owns `WorkbenchState`, store composition, domain slices,
  selectors, and pure workbench helpers used while mutating state.
- It never imports from `apps/desktop`, Electron, or Node-only runtime modules.
- Host capabilities are injected through `WorkbenchHost` / `KveriaBridge`
  supplied by the desktop composition wrapper (`apps/desktop/src/store.ts`).
  State slices read host bridge calls through `host.getBridge` and optional
  side effects (`persistProfilePatch`, `writeClipboardText`) without touching
  `window.kveria` directly.
- Rendering-only UI components live in `@kveria/workbench-ui` and consume
  package types and state actions through typed props.

## Slices

- `hydrate` — profile, vault, plugin, credential, and graph hydration from host.
- `profile-workspace` — profile appearance (including persisted plugin theme
  selection `appearance.themeId` and built-in theme fallback clearing), workspace
  layout, splits, floating panels, scratchpad, and graph panel actions.
- `onboarding` — first-launch onboarding, keymap overrides, hardware acceleration.
- `notes` — editor buffers, serialized note save queue, conflict recovery, attachments.
- `canvas` — `.kvcanvas` document load/create/save, optimistic concurrency, conflict recovery, tab opening, watcher reconciliation, validated export save bridge (`exportCanvas`), saved Vault Graph views (snapshot/linked `.kvcanvas` persistence, linked live materialization/refresh, and no automatic writes for the live graph projection), explicit bounded Canvas selection context for Agent Chat chips/Ask Agent handoff, plus changed-node highlights and a bounded undo stack for approved Agent canvas changes. Agent writes pass explicit canvas context (`filePath`/selection IDs/summary) through the validated host bridge; selection context is never inferred from DOM or host globals.
- `workflow` — `.kvflow` document load/create/save, per-path canonical undo/redo history, deterministic command mutations, DSL import, offline template creation, optimistic concurrency/conflict recovery, external watcher reconciliation, run state/event streaming, cancel/pause/resume/retry/run-from-here, cache invalidation, and trace-friendly action errors.
- `vault` — vault open/create/rename/trash/move/copy, link updates, and source mounts.
- `ui` — explorer UI toggles, vim preview, command palette, and vault grep.
- `query` — QCCE search, synthesis handoff, and L1 extraction consent/plan.
- `terminal` — Agent Terminal drawer and PTY session actions.
- `reader` — reader navigation, visual annotations, OCR, bookmarks, anchors.
- `explorer` — explorer selection (including `.kvflow` workflow file kind recognition) and dropped file import status.
- `profile` — avatar, explorer view mode, item customizations, file groups.
- `evidence` — evidence filter and card navigation.
- `recovery` — recovery actions and vault mount status/dialogs.
- `settings` — settings, privacy/cost, credential refs, provider bindings.
- `plugins` — plugin lifecycle, consent, enablement, bridge refresh.
- `agent-sessions` — session selection, fork, rewind, compaction, history.
- `agent-runtime` — context inspection, streaming events, prompts, approvals.

## Plugin theme selection helpers

`helpers/plugin-themes.ts` exposes `resolveActivePluginThemeState()` and
`compileActivePluginTheme()` which resolve persisted `plugin:<pluginId>:<themeId>`
selection ids against the active granted `activePluginContributions.themes`
catalog, report missing/invalid fallback state, and compile validated tokens to
the existing host CSS custom property map (with light/dark resolution for
`appearance: "both"` and reduced-motion handling). No plugin code or raw CSS
strings are evaluated in the renderer.
