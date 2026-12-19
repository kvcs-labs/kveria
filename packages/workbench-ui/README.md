# `@kveria/workbench-ui`

Portable React 19 workbench UI components and presentation helpers for Kveria
desktop, browser harnesses, and SSR tests.

## Boundary

- This package owns the reusable workbench surface: Explorer, dialogs,
  inspector panels, icons, file-type glyphs (including `.kvcanvas` diagram
  and `.kvflow` workflow recognition), built-in and plugin theme pickers
  (`PluginThemePicker` with token swatches/source badges/appearance labels and
  localized fallback warning), avatar pickers, command palette, evidence/QCCE
  controls, agent chat panel (streaming transcripts, explicit active-canvas/
  selection context chip with clear action, localized inline approval cards
  with trust badges and preview summaries), drop-import UI, and plugin view
  shells plus their pure presentation helpers.
- It never imports from `apps/desktop`, Electron preload/main modules, or
  Node-only runtime code. Store snapshots arrive through typed props and domain
  contracts from `@kveria/workbench-state` and sibling domain packages.
- Preload bridge access and safe external URL opening are injected through
  `configureWorkbenchUiHost` from the desktop composition barrel
  (`apps/desktop/src/workbench/index.ts`), which wires the desktop-specific
  helpers in `apps/desktop/src/workbench/types.ts`. Unconfigured hosts fail
  closed.
- Tailwind scans this package through `@source` entries in
  `apps/desktop/src/styles/tokens.css`. OKLCH tokens, curated theme blocks, and
  pre-paint `theme-init` behavior remain owned by the desktop app shell.
- The desktop app keeps compatibility re-exports in
  `apps/desktop/src/workbench/index.ts` and desktop-specific bridge helpers in
  `apps/desktop/src/workbench/types.ts`.
