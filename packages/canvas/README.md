# `@kveria/canvas`

Browser-safe `.kvcanvas` document core and hybrid Canvas Panel for Kveria.

## Boundaries

- `@kveria/canvas/core` (headless entry) contains zero React, DOM, Electron, or
  Node-only imports. It owns strict document validation, migrations,
  forward-compatible preservation of unknown node types/fields/extensions,
  deterministic command/history snapshots, Ink outline generation
  (`perfect-freehand` wrapper), hit-testing/lasso geometry, vector export hooks,
  and structured Agent annotation contracts.
- `@kveria/canvas` (main entry) adds the hybrid React Canvas Panel: React Flow
  (`@xyflow/react`) DOM nodes/SVG edges + a per-panel VectoJS `CanvasSurface`
  layer (`@kveria/canvas-surface`) for theme background, Ink rendering, and
  selection HUD, synchronized through one shared `CanvasViewport`.
- Runtime state (viewport transient transform, active tool, drag, lasso draft)
  never persists into `.kvcanvas`; persisted documents remain deterministic.
- Ink strokes store raw world-space points only. Derived outlines are
  regenerated deterministically at render/export time.

## Validation & Limits

`CANVAS_LIMITS` bounds file bytes (16 MiB), node/edge/layer/resource counts,
strokes, points per stroke, total stroke points/bytes, IDs, coordinates, text
sizes, colors, safe Vault-relative resource paths, and extension JSON shapes.
Prototype-pollution keys, control characters, arbitrary HTML/scripts,
`javascript:` URLs, absolute host paths, traversal, and symlink escapes fail
closed.

## Persistence

Vault reads/writes go through validated Electron IPC/preload contracts
(`readCanvas`, `saveCanvas`, `createCanvas`) with atomic writes,
`expectedSha256` optimistic concurrency, read-only SourceRef rejection, path
confinement, watcher self-write suppression, and explicit conflict/deleted
recovery actions in the workbench state slice.
