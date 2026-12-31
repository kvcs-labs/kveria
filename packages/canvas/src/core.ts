/**
 * Headless, browser-safe `@kveria/canvas` core entry point.
 *
 * Contains zero React, DOM, Electron or Node-only imports so document
 * validation, history, Ink outline generation, export hooks and Agent
 * contracts can run in the browser, Bun tests, CLI and future worker contexts.
 */
export * from "./limits.ts";
export * from "./types.ts";
export * from "./graph-view.ts";
export * from "./linked-view.ts";
export * from "./linked-view-document.ts";
export * from "./node-registry.ts";
export * from "./builtin-node-definitions.ts";
export * from "./plugin-node-definitions.ts";
export * from "./sandbox-bridge.ts";
export * from "./validation.ts";
export * from "./migrations.ts";
export * from "./stroke-outline.ts";
export * from "./ink-geometry.ts";
export * from "./spatial-index.ts";
export * from "./ink-tile-cache.ts";
export * from "./brush-presets.ts";
export * from "./paper-layout.ts";
export * from "./pdf-backdrop.ts";
export * from "./ink-links.ts";
export * from "./math-render.ts";
export * from "./shape-geometry.ts";
export * from "./stylus-input.ts";
export * from "./history.ts";
export * from "./export-hooks.ts";
export * from "./export-types.ts";
export * from "./export-common.ts";
export * from "./export-markdown.ts";
export * from "./export-mermaid.ts";
export * from "./export-json-canvas.ts";
export * from "./export-svg.ts";
export * from "./export-png.ts";
export * from "./export-webm.ts";
export * from "./export-pdf.ts";
export * from "./export-pdf-merge.ts";
export * from "./export-html.ts";
export * from "./export-excalidraw.ts";
export * from "./export-drawio.ts";
export * from "./export.ts";
export * from "./motion.ts";
export * from "./motion-player.ts";
export * from "./motion-timeline.ts";
export * from "./motion-render.ts";
export * from "./generator-dsl.ts";
export * from "./actor-behavior-dsl.ts";
export * from "./canvas-actors.ts";
export * from "./plugin-motion-host.ts";
export * from "./builders.ts";
export * from "./agent-tools.ts";
