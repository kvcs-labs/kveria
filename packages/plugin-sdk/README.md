# `@kveria/plugin-sdk`

Apache-2.0 licensed plugin contracts for Kveria: manifest validation,
capability bitmasks, sandboxed Custom Provider helpers, format ingestors, and
validated extension contributions.

## Canvas node contributions

`PluginManifest.contributes.canvasNodes` (and the `extensions.canvasNodes`
alias) declares typed Canvas node types using the same contract as
`@kveria/canvas`:

- Declarative (default): `renderer: { tier: "declarative", view: "form" |
"table" | "markdown" | "image" | "key-value" | "controls", fields? }` rendered
  by host-provided safe React components with no plugin JavaScript injection.
- Sandboxed rich UI: `renderer: { tier: "sandboxed", entry:
"ui/renderer.html", sha256: "<64 hex>", capabilities?: [...], timeoutMs?,
maxPayloadBytes?, maxMessagesPerSecond? }`. Entries must be safe relative
  `.html` paths; checksums are mandatory and inline HTML/script/code fields are
  rejected.
- `trusted` renderers are reserved for host-bundled components and are rejected
  in plugin manifests.

Contributions must declare the `ui:panel` capability; sandboxed `vault.read` /
`media.read` require `vault:read`, and `vault.write` requires `vault:write`.
See `@kveria/canvas` README for the definition contract, bridge protocol,
security checklist, and authoring guide.

## Workflow node contributions

`PluginManifest.contributes.workflowNodes` (and `extensions.workflowNodes`)
declares sandboxed workflow node packs validated by
`validatePluginWorkflowNodesContribution()`:

- `type`/`typeVersion` with reserved bundled node types and prefixes rejected.
- Typed `ports` (`input`/`output`, safe `dataType`, `required`, `multiple`),
  declarative `configSchema.fields`, and `defaultConfig` validated against
  declared field keys/defaults.
- `requiredCapabilities` must be declared in `manifest.capabilities` (no
  escalation); `network:outbound` requires a non-empty `networkAllow` allowlist.
- Bounded `executor` descriptor: JSON-RPC `method` (default
  `workflow.node.execute`), `timeoutMs`, `maxConcurrency`, `maxPayloadBytes`,
  `maxCallsPerRun`, optional `cancelMethod`.
- Optional `ui` trust descriptor: host-rendered `declarative` or `sandboxed`
  with confined relative entry + pinned SHA-256 checksum and timeout/payload/
  rate bounds (no plugin `trusted` tier).
- Declared `exportCapabilities`, `agentTool` metadata, lifecycle `status`, and
  basic `triggers` (`manual`, `agent`, `mcp`, `cli`). `schedule`, `file-watch`,
  and `webhook` are reserved future extension points and rejected in v0.1.0.

Executors run only inside the plugin host's isolated runtime through the
validated bridge; manifests are parsed with parity in `.kvpkg`/lifecycle
integrity checks, and untrusted/unsigned packs remain subject to the same
consent/checksum/registry verification as other plugin contributions.
