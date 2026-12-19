# `@kveria/workflow`

Browser-safe `.kvflow` workflow document contract and headless durable runtime for Kveria.

## Boundaries

- `@kveria/workflow/core` contains zero Node, Electron, React, or DOM-only imports.
  It owns the strict canonical `.kvflow` schema (`format: "kveria.workflow"`,
  `schemaVersion: 1`, `engineVersion: 1`), forward-compatible unknown field/node
  type preservation, schema migration framework, typed variable validation,
  versioned node type registry with schema-driven config metadata and host
  execution adapters, built-in control/test primitives, core node pack v1,
  deterministic history commands, compact authoring DSL compiler, offline
  templates, auto-layout, connection validation, and the headless execution
  engine.
- `@kveria/workflow/ui` is the browser-only React Flow authoring surface:
  palette, typed handles/connection validation, schema-driven inspector,
  variables/runPolicy editors, run controls, debug/trace panel, DSL preview and
  import, template gallery, conflict banners, keyboard shortcuts, and EN/zh-CN
  i18n under strict CSP/a11y constraints.
- `@kveria/workflow` (main entry) adds durable XDG-state orchestration:
  SQLite run history/node traces/logs/checkpoints/cache under
  `$KVERIA_STATE_PATH/workflows/workflows.sqlite`, content-addressed artifact
  storage under `$KVERIA_STATE_PATH/workflows/artifacts`, K-10 redaction, and
  bounded retention pruning.
- Runtime orchestration runs in the calling host/main process (outside the
  renderer event loop) and streams validated redacted run/node events to
  subscribers and Electron IPC.

## `.kvflow` Document Contract

- Canonical fields: `format`, `schemaVersion`, `engineVersion`, `id`, `name`,
  optional `description`/`metadata`, typed `variables`, `runPolicy`, `nodes`,
  `edges`, and `extensions`. Unknown fields and unknown node types are preserved
  through validation/migration/serialization.
- Strict validators reject prototype-pollution keys, control characters,
  unsafe markup in UI strings, non-finite numbers, invalid/duplicate IDs,
  duplicate edges, missing node/port references, typed port incompatibilities,
  invalid required inputs, unbounded counts/sizes, and cycles unless a cycle
  passes through an explicit loop primitive.
- Node types are versioned through `WorkflowNodeTypeRegistry`; runtime execution
  requires registered `(type, typeVersion)` pairs while document validation can
  preserve unknown types for forward compatibility.

## Run Policy & Built-ins

`runPolicy` bounds `maxDurationMs`, `maxCostUsd`, `maxTokens`,
`maxParallelNodes`, `approvalMode`, default timeout/retry/backoff, `failFast`,
and `cacheEnabled`.

Built-in test/control primitives (`core.*` v1): `start`, `end`, `transform`,
`condition`, `wait`, `approval` stub, `loop`, `foreach`, `map`, `fanout`,
`join`, `merge`, and `subflow`. Loop/fanout/subflow bodies embed validated
`{ nodes, edges }` graphs.

Core workflow node pack v1 (`DEFAULT_WORKFLOW_REGISTRY`) adds typed ports,
config schemas, and bounded executors for:

- Control: `start`, `end`, `flow.branch`, `flow.condition`, `flow.loop`,
  `flow.foreach`, `flow.parallel`, `flow.fanout`, `flow.join`, `flow.subflow`,
  `human.approval` (approval-mode gated with host adapter), `flow.delay`.
- AI/data/integration: `agent.builtin`, `agent.acp`, `llm.complete`
  (credential refs, token/cost caps), `qcce.query`, `vault.search`,
  `vault.read_note`, `vault.write_note` (approval-gated, Vault-relative path
  confinement), `canvas.add_evidence` (`.kvcanvas` host write),
  `canvas.generate_nodes` (`canvas.write`, side-effectful, non-cacheable
  generator bake into a confined `.kvcanvas` with optional `expectedSha256`
  conflict check), `canvas.render_motion` (`vault.read`, read-only, cacheable
  sanitized `svg`/`animated-svg` motion render with `timeMs`/`frameRate`/
  `durationMs`/`theme`), `mcp.tool`, `plugin.tool`, `data.template`,
  `data.transform`, `data.table`, `export.markdown`, `export.svg` (reusing
  `@kveria/canvas` exporters).

`canvas.add_evidence` and `canvas.generate_nodes` are capability-gated
(`canvas.write`) side-effectful nodes that follow the same workflow-tool
approval behavior as other side-effectful Canvas writes: direct headless runs
enforce capabilities and writable SourceRef confinement, while workflow tool
runs require explicit host approval before execution. `canvas.render_motion`
never mutates Vault files; raster/video formats are rejected because the
main-process Canvas2D renderer is unavailable in headless workflow execution,
and live plugin generators without host outputs fail closed with warnings.

Provider-backed/side-effectful nodes require explicit engine capabilities and an
injected `WorkflowNodeExecutionHost`; without one they fail closed with
structured `CAPABILITY_DENIED`. No node executes arbitrary shell/code or
untrusted plugin JavaScript.

## Authoring, DSL, History & Templates

- Canonical `.kvflow` JSON remains the single source of truth.
- `WorkflowHistory` applies deterministic `WorkflowCommand` mutations with
  snapshot/diff-based undo/redo; workbench-state stores per-path history.
- `compileWorkflowDsl()` parses a YAML-like `kvflow` block (including fenced
  markdown blocks, `|`/`>` block scalars, inline flow values, `next`/`nextTrue`/
  `nextFalse`/`approved`/`rejected` sugar, explicit edges, and node map form)
  into canonical `.kvflow` JSON with line/column `DSL_SYNTAX_ERROR`,
  `DSL_SEMANTIC_ERROR`, and `DSL_VALIDATION_ERROR` diagnostics.
- `WORKFLOW_TEMPLATES` bundles offline starter templates: `research-brief`,
  `vault-classify-summarize`, `approval-gated-write-note`, and
  `evidence-to-canvas`.
- `validateWorkflowConnection()` shares typed port/approval/multiplicity rules
  between the editor and document validator; `computeWorkflowAutoLayout()`
  provides deterministic layered layout moves.

## Runtime Guarantees

- DAG scheduling with bounded concurrency, retries/backoff, node/run timeouts,
  cooperative cancellation (`AbortSignal`), disabled/skipped branch semantics,
  deterministic seed plumbing, and structured error codes.
- Pause/resume and failed-node checkpoint resume (`resume(runId,
{ fromFailedNode: true })`), with persisted checkpoints after node boundaries.
- Deterministic node output cache keyed by node type/version/config/input hashes
  and seed; side-effectful or non-cacheable nodes never cache. Selective
  invalidation via `invalidateNodeIds`/`invalidateCache`.
- Large outputs above the inline threshold are stored content-addressed with
  `workflow-artifacts/<prefix>/<sha256>` refs, size caps, redaction, and
  bounded GC.
- Durable SQLite run history, node traces (including input/output previews),
  logs, tokens/cost/duration, errors, and checkpoints with redaction and
  retention pruning.
- Workbench integration adds `.kvflow` Explorer file kind, workflow panel kind
  (`PanelKind = "workflow"`), persistence/conflict/external-change slices,
  streamed run state, `kveria:workflow:listRuns` IPC, ribbon/command palette
  entries, template gallery, DSL validation/preview/import, and Playwright E2E
  coverage.

## Workflow Tools (Built-in Agent / Local MCP / CLI)

The main entry exports `createWorkflowToolService()`, `scanWorkflowCatalog()`,
and `buildWorkflowAgentTools()`:

- **Catalog**: scans active Vault `SourceRef` roots for `.kvflow` files
  (symlink-free, bounded depth/count/size, strict registry validation) and
  resolves workflows by `workflowId` or confined Vault-relative path.
- **Built-in Agent tools**: `workflow_list`, `workflow_validate`,
  `workflow_run`, `workflow_get_run`, `workflow_cancel`, and bounded authoring
  tools `workflow_draft`, `workflow_repair`, `workflow_save`. Per-workflow
  `workflow_run_<slug>` tools derive JSON-schema inputs directly from declared
  workflow variables, and generic `workflow_run` embeds per-workflow input
  schemas under `x-workflow-input-schemas`. Read-only list/validate/draft/repair
  need no write approval; side-effectful runs and saves request inline approval
  with node/target/preview metadata and respect the capability lattice.
- **Run semantics**: variables are resolved with defaults/validation before
  start; required capabilities are enforced against host-allowed capabilities;
  budget overrides are clamped to `min(workflowPolicy, hostCap, override)` and
  can never raise caps; runs stream/poll events and return structured
  status/output preview/artifacts/usage/cost/trace summary/redacted logs;
  cancellation propagates cooperatively through the runtime.
- **Authoring bounds**: drafts accept a description, bundled template id, or
  allowlisted structured plan; unknown, plugin/MCP, script, or HTML content is
  rejected; structural repairs fill missing positions/defaults and diagnose
  failed run traces; saves require explicit approval and enforce confinement,
  writable SourceRefs, and `expectedSha256` conflict rules.
- **Canvas context**: explicit active canvas/selection context supplied by the
  host can seed matching workflow variables (`canvasPath`, `sourceRefId`,
  `selection`); nothing is inferred from the DOM.
- **MCP parity**: Kveria Local MCP exposes `workflow_list`, `workflow_validate`,
  `workflow_run`, `workflow_get_run`, and `workflow_cancel` with ACL-derived
  capabilities, SourceRef confinement, clamped budgets, structured error codes,
  and mandatory host approval for side effects (external MCP/ACP callers cannot
  self-approve). Polling/long-polling (`workflow_get_run { runId, waitMs? }`) is
  the streaming contract, with cancel via `workflow_cancel`.
- **CLI parity**: `kveria workflow list|validate|run|status|cancel <vault> ...`
  uses the same service, budgets, approvals (`--approve-writes`), JSON output,
  and error codes.
- **Trust distinction**: Built-in Agent approvals are inline in the session
  transcript with capability-lattice gating and host-injected tools; external
  MCP/ACP callers are `Vault-Confined MCP Tool` clients that require an explicit
  host approval callback in-process and fail closed when absent; CLI requires
  explicit flags/interactive confirmation and runs in the local user's terminal
  trust boundary.

## Live Host Adapters

`createAgentWorkflowExecutionHost()` in `@kveria/agent` provides the injected
`WorkflowNodeExecutionHost` used by Electron Main and CLI:

- `agent.builtin` / `agent.acp` reuse `AgentSessionRunner` (provider bindings,
  ACP clients/sessions, tool approvals, cancellation, usage/cost, quota and
  billing metadata); workflow-spawned runs disable nested workflow tools.
- `llm.complete` reuses profile/plugin provider bindings, credential references
  through host scoped fetch, OpenAI-compatible streaming/abort, Air-Gap/network
  validation, and measured token/cost caps.
- `vault.search` / `qcce.query` / `vault.read_note` / `vault.write_note` reuse
  confined Vault mounts, source writability, KVCS/QCCE retrieval, and
  redaction; `canvas.add_evidence` reuses validated Canvas Agent commands and
  atomic `expectedSha256` persistence; `canvas.generate_nodes` resolves the
  confined writable `.kvcanvas`, runs DSL generators through `@kveria/canvas`
  core (or plugin generators through the injected plugin motion bridge) and
  applies a single `generator/bake` command atomically with conflict detection;
  `canvas.render_motion` reads a confined `.kvcanvas` (including read-only
  SourceRefs), validates/migrates it and exports sanitized SVG or animated SVG
  text with bounded warnings; `mcp.tool` / `plugin.tool` delegate to injected
  MCP/plugin host boundaries and fail closed when unconfigured.

## Plugin Workflow Node Packs

Plugins declare `contributes.workflowNodes` with typed ports, config schemas
and defaults, capability requirements (`manifest.capabilities` must declare
them; `network:outbound` requires `networkAllow`), approval hints, bounded
JSON-RPC executor descriptors (`method`, timeout, concurrency, payload and
per-run call limits, optional cancel method), optional declarative/sandboxed UI
trust descriptors, export capabilities, Agent metadata, and basic
`manual`/`agent`/`mcp`/`cli` triggers (`schedule`/`file-watch`/`webhook` are
reserved future extension points and rejected in manifests). Reserved bundled
node types and prefixes are rejected.

`createPluginWorkflowNodeRegistrations()` / `mergePluginWorkflowNodeRegistry()`
merge deterministically sorted active plugin nodes into the default registry.
`PluginWorkflowNodeExecutorBridge` in `@kveria/plugin-host` validates bounded
JSON payloads, enforces per-run call limits, per-node concurrency slots,
timeouts, cancellation with optional cancel RPC, normalized output/usage, and
isolated runtime execution via `PluginLifecycleManager.invokePluginWorkflowNode`
(same lifecycle/capability/SourceRef/hot-teardown boundaries as other plugin
contributions). Failures surface as structured workflow errors without leaking
plugin crashes into the host.
