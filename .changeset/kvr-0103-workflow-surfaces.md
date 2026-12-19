---
"@kveria/workflow": minor
"@kveria/agent": minor
"@kveria/mcp": minor
"@kveria/cli": minor
"@kveria/plugin-sdk": minor
"@kveria/plugin-host": minor
"@kveria/desktop": patch
---

Expose `.kvflow` workflows as first-class Built-in Agent, Local MCP, and CLI
tools and add the sandboxed plugin workflow node-pack SDK:

- Shared Vault workflow catalog + tool service with schema-derived variable
  inputs, read-only list/validate, capability and budget clamping, inline
  approval-gated side effects, bounded draft/repair/save authoring, conflict
  checks, redacted trace/artifact/cost inspection, polling/streaming contract,
  and cooperative cancellation.
- Live Electron Main/CLI workflow node execution host adapters reusing
  AgentSessionRunner (built-in/ACP), provider bindings/credential scoped fetch,
  Vault/QCCE/Canvas host APIs, and MCP/plugin boundaries with fail-closed
  localized errors.
- Kveria Local MCP workflow tools (`workflow_list`, `workflow_validate`,
  `workflow_run`, `workflow_get_run`, `workflow_cancel`) with ACL-derived
  capabilities, SourceRef confinement, budget caps, and fail-closed host
  approval; CLI `kveria workflow list|validate|run|status|cancel` JSON parity.
- `contributes.workflowNodes` plugin SDK/manifest validation, `.kvpkg`/registry
  parity, deterministic registry merge, and isolated `PluginWorkflowNodeExecutorBridge`
  with payload/call/concurrency/timeout/cancel guards and hot teardown.
