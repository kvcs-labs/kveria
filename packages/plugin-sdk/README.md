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
