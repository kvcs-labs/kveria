# Third-Party Dependencies

Runtime dependencies shipped or consumed by `@kveria/*` packages:

| Package                 | Version  | License      | Purpose                                                                                                                                                   |
| :---------------------- | :------- | :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kvcs/core`            | `0.0.2`  | `Apache-2.0` | Rust/WASM KVCS ledger engine, QCCE closure builder, TMS impact analyzer, and `doctor` verifier                                                            |
| `@vectojs/core`         | `1.40.1` | `MIT`        | Retained Canvas 2D scene graph, renderer, and semantic accessibility projection for `@kveria/canvas-surface`, `@kveria/canvas`, and `@kveria/vault-graph` |
| `@vectojs/graph-layout` | `0.3.0`  | `MIT`        | Deterministic 2D Barnes-Hut force layout simulation for `@kveria/canvas-surface` and `@kveria/vault-graph`                                                |
| `@xyflow/react`         | `13.1.0` | `MIT`        | Hybrid Canvas Panel React Flow DOM node/SVG edge host synchronized with the VectoJS Ink/HUD layer                                                         |
| `perfect-freehand`      | `1.2.3`  | `MIT`        | Replaceable freehand stroke-outline algorithm wrapper used by `@kveria/canvas` Ink rendering/export                                                       |
| `node-pty`              | `1.1.0`  | `MIT`        | Native pseudo-terminal backend for the opt-in Agent Terminal drawer                                                                                       |
| `react`                 | `19.3.1` | `MIT`        | UI component runtime for `@kveria/workbench-ui` and `@kveria/desktop`                                                                                     |
| `react-dom`             | `19.3.1` | `MIT`        | DOM renderer for `@kveria/desktop`                                                                                                                        |
| `lucide-react`          | `1.89.0` | `ISC`        | Accessible icon set rendered by `@kveria/workbench-ui` and vault graph surfaces                                                                           |
| `unicode-emoji-json`    | `0.9.0`  | `MIT`        | Offline emoji metadata used by the `@kveria/workbench-ui` avatar picker                                                                                   |
| `zustand`               | `5.1.0`  | `MIT`        | Lightweight reactive store for UI & multi-Vault state                                                                                                     |
| `dockview-core`         | `8.11.1` | `MIT`        | Multi-tab and split-pane docking layout engine                                                                                                            |
| `rebook`                | `0.8.0`  | `MIT`        | Pure-TS EPUB, MOBI, and KF8/AZW3 ebook parser used by the Electron main process                                                                           |
| `@xmldom/xmldom`        | `0.9.12` | `MIT`        | XML DOM parser and serializer for the main-process ebook DOM adapter                                                                                      |
