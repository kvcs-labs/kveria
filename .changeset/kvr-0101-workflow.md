---
"@kveria/workflow": minor
"@kveria/desktop-ipc": patch
"@kveria/workbench-state": patch
"@kveria/workbench-ui": patch
"@kveria/storage": patch
"@kveria/vault-graph": patch
---

Add the browser-safe `@kveria/workflow` `.kvflow` v1 document contract
(strict validation, migrations, typed ports/cycles, versioned node registry,
built-in control primitives, headless engine) and durable XDG-state SQLite
runtime with bounded concurrency, retries, cancellation, pause/checkpoint and
failed-node resume, deterministic caching/invalidation, content-addressed
artifacts, K-10 redaction, retention pruning, validated Electron IPC/preload
streaming, Vault persistence, and `.kvflow` workflow file-kind recognition.
