# `@kveria/workflow`

Browser-safe `.kvflow` workflow document contract and headless durable runtime for Kveria.

## Boundaries

- `@kveria/workflow/core` contains zero Node, Electron, React, or DOM-only imports.
  It owns the strict canonical `.kvflow` schema (`format: "kveria.workflow"`,
  `schemaVersion: 1`, `engineVersion: 1`), forward-compatible unknown field/node
  type preservation, schema migration framework, typed variable validation,
  versioned node type registry, built-in control/test node primitives, and the
  headless execution engine.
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
- Durable SQLite run history, node traces, logs, tokens/cost/duration, errors,
  and checkpoints with redaction and retention pruning.
