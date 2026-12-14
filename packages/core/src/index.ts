export * from "./paths.ts";
export * from "./i18n/index.ts";
export * from "./vault/manifest.ts";
export * from "./vault/path-utils.ts";
export * from "./vault/mounts.ts";
export * from "./vault/target-resolver.ts";
export * from "./vault/keybindings.ts";
export * from "./vault/reconciler.ts";
export * from "./security/lattice.ts";
export * from "./context/three-zone.ts";
export * from "./kvcs/index.ts";
export * from "./retrieval/coverage.ts";
export * from "./retrieval/fuzzy-and-grep-browser.ts";
export * from "./retrieval/l0-spans.ts";
export * from "./retrieval/l1-extraction-queue.ts";
export * from "./retrieval/qcce-pipeline.ts";
export * from "./retrieval/qcce-wasm.ts";
export * from "./retrieval/vault-grep.ts";
export * from "./storage/index.ts";
export * from "./harness/index.ts";
export * from "./commands/index.ts";
export * from "./plugins/index.ts";
export * from "./agent/index.ts";
export * from "./mcp/index.ts";
export * from "./acp/index.ts";

/** Current `@kveria/core` package release version. */
export const KVERIA_CORE_VERSION = "0.0.1";
