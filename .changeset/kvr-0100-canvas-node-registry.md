---
"@kveria/canvas": minor
"@kveria/plugin-sdk": minor
"@kveria/plugin-host": minor
"@kveria/workbench-state": patch
---

Add the pluggable Canvas node extension SDK: typed browser-safe node registry
and definition contract with versioning/migrations, export/Agent/port metadata,
three renderer trust tiers (host-rendered declarative allowlist, bundled trusted
React nodes, and sandboxed iframe UI renderers with capability-scoped
postMessage RPC/timeouts/payload caps), validated `contributes.canvasNodes`
manifest and lifecycle catalog support, and Playwright coverage for DOM
isolation, sandboxed RPC allow/deny/timeout, CSP isolation, and unknown-node
fallback.
