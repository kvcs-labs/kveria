/**
 * Browser-safe `/core` entry for `@kveria/workflow`.
 *
 * Contains zero Node, Electron, React, or DOM-only imports so `.kvflow`
 * validation, migration, the versioned node type registry, built-in control
 * builtins, and the headless execution engine can run in browser, worker,
 * Bun, CLI, and durable runtime contexts.
 */
export * from "./limits.ts";
export * from "./errors.ts";
export * from "./i18n.ts";
export * from "./types.ts";
export * from "./json.ts";
export * from "./policy.ts";
export * from "./variables.ts";
export * from "./registry.ts";
export * from "./builtins.ts";
export * from "./core-nodes.ts";
export * from "./default-registry.ts";
export * from "./plugin-nodes.ts";
export * from "./validation.ts";
export * from "./migrations.ts";
export * from "./history.ts";
export * from "./layout.ts";
export * from "./connection.ts";
export * from "./dsl.ts";
export * from "./templates.ts";
export * from "./triggers.ts";
export * from "./engine.ts";
