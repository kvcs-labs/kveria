---
"@kveria/canvas": minor
"@kveria/desktop-ipc": minor
"@kveria/workbench-state": patch
"@kveria/workbench-ui": patch
"@kveria/desktop": patch
---

Add capability-aware Canvas import/export adapters and fidelity warnings:
lossless `.kvcanvas`, JSON Canvas `.canvas` import/export, sanitized Markdown
outline, Mermaid `.mmd`/fence export, deterministic SVG and local Canvas2D PNG
snapshots including Ink outlines, explicit unsupported/skipped node reporting,
bounded validated Electron export/import IPC with path confinement and
collision-safe saving, localized EN/zh-CN export/import dialogs, and adapter
extension points for future PDF/HTML/video/Excalidraw/Draw.io formats.
