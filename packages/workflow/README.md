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
  confinement), `canvas.add_evidence` (`.kvcanvas` host write), `mcp.tool`,
  `plugin.tool`, `data.template`, `data.transform`, `data.table`,
  `export.markdown`, `export.svg` (reusing `@kveria/canvas` exporters).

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
