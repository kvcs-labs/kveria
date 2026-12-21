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
  `.html` paths (non-empty segments, no `.`/`..`/backslashes/colons); checksums
  are mandatory and inline HTML/script/code manifest fields are rejected.
  Renderer files live in the plugin package and are pinned by `.kvpkg`
  `CHECKSUMS.sha256`; the desktop host mounts the verified entry through the
  strict `kveria-plugin-asset://` scheme with scheme-scoped CSP and hashes for
  verified inline script/style blocks (no `unsafe-inline`, no `allow-same-origin`,
  no remote assets). Additional JS/CSS/image assets must use relative paths
  within the same plugin-node URL scope.
- `trusted` renderers are reserved for host-bundled components and are rejected
  in plugin manifests.

Contributions must declare the `ui:panel` capability; sandboxed `vault.read` /
`media.read` require `vault:read`, and `vault.write` requires `vault:write`.
Sandboxed renderer capabilities additionally accept `action.dispatch` for
bounded declarative actor actions mediated by the host Canvas actor world
(`{ action }` payloads validated against the closed `CanvasActorAction` union);
built-in `generator` and `control` node types are reserved and rejected for
plugin contributions.
Runtime consumption: active contributions are exposed through the typed
`activePluginContributions.canvasNodes` catalog
(`ActivePluginCanvasNodeEntryUi`: plugin metadata, validated contribution,
`grantedCapabilities`, optional `allowedSourceRefIds`) and converted in the
workbench by `@kveria/canvas/core` into validated `CanvasNodeDefinition`s for
the Canvas Panel and projected/linked views. Desktop IPC validates each active
entry with the same canonical parser and requires the `ui:panel` grant.
Sandboxed renderer capabilities are intersected with effective plugin grants
at conversion time, and host `vault.read`/`media.read` callbacks additionally
enforce `vault:read` plus `allowedSourceRefIds` confinement; approval/export
requests fail closed with `METHOD_UNAVAILABLE` until a safe host dialog
integration exists. Desktop IPC resolves verified renderer assets only for
active `ui:panel` contributions whose installed package version, lockfile
digest, package `CHECKSUMS.sha256`, and pinned `renderer.sha256` all match.
Hot plugin disable/revoke/Vault switch immediately removes definitions and
denies further `kveria-plugin-asset://` requests so existing nodes fall back to
the localized unknown-node placeholder.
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
  `triggers` (`manual`, `agent`, `mcp`, `cli`, `schedule`, `file-watch`,
  `webhook`). Non-interactive durable lanes are accepted only with explicit
  safety declarations: all three require `requiresApproval: true`; `file-watch`
  additionally requires `requiredCapabilities` to include `vault:read`;
  `webhook` additionally requires `network:outbound` (and therefore a non-empty
  `manifest.networkAllow` allowlist). Invalid combinations remain rejected with
  parity between SDK validation and `.kvpkg` manifest parsing.

Executors run only inside the plugin host's isolated runtime through the
validated bridge; manifests are parsed with parity in `.kvpkg`/lifecycle
integrity checks, and untrusted/unsigned packs remain subject to the same
consent/checksum/registry verification as other plugin contributions.

## Motion / generator node contributions

`PluginManifest.contributes.motionNodes` (and the `extensions.motionNodes`
alias) declares sandboxed Canvas motion/generator and behavior nodes validated
by `validatePluginMotionNodesContribution()`:

- `type`/`typeVersion` with reserved types (`generator`, `control`, `actor`)
  and prefixes (`core.`, `kveria.`, `canvas.`, `plugin.`, `motion.`) rejected;
  at most 128 contributions per manifest.
- Bounded `label`/`description`/`category`/`icon`, declarative
  `configSchema.fields` (`string`, `text`, `number`, `integer`, `boolean`,
  `select`, `json`) with min/max/options/defaults, and `defaultConfig` keys
  validated against declared fields (required fields need a default).
- `requiredCapabilities` must already be declared in
  `manifest.capabilities`; `network:outbound` additionally requires a non-empty
  `networkAllow` allowlist and is blocked in offline/Air-Gapped mode.
- `role`: `"generator"` (default), `"behavior"`, or `"both"` (behavior mode
  receives bounded actor/world/event context and returns
  `{ state?, action?, actions?, events? }`).
- `executor`: JSON-RPC `method` (default `motion.node.execute`),
  `timeoutMs` (default 1000, max 30000), `maxConcurrency` (default 4, max 8),
  `maxPayloadBytes` (default 262144, max 1048576), `maxCallsPerSecond`
  (default 30, max 120), optional `cancelMethod`.
- Optional `exportCapabilities` (`markdown`/`svg`/`json`), `agentTool`, and
  lifecycle `status`. No `requiresApproval` flag exists in v1: motion nodes
  are pure bounded computation and still require capability grants/policy.

### Authoring & security contract

Plugin executors run only inside the isolated `@kveria/plugin-host` runtime
through `PluginLifecycleManager.invokePluginMotionNode` and the bounded
`PluginMotionNodeExecutorBridge` (per-node concurrency, per-second rate limit,
payload/output byte ceilings, timeout/cancel propagation, hot teardown on
disable/revoke/uninstall). The runtime receives a bounded request:

```json
{
  "executionId": "mnode-...",
  "nodeType": "com.example.motion.particles",
  "typeVersion": 1,
  "mode": "generator",
  "nodeId": "gen-1",
  "timeMs": 500,
  "frame": 15,
  "fps": 30,
  "durationMs": 5000,
  "seed": 3,
  "config": { "count": 4, "label": "Particle" }
}
```

Generator mode must return `{ "output": { "nodes": [], "edges": [], "strokes": [], "tracks": [] }, "usage": { "steps": 1 } }`;
outputs are structurally bounded by the host (max 256 nodes / 512 edges /
128 strokes / 256 tracks / 2 MiB) and semantically normalized by
`@kveria/canvas` core (deterministic `generator/bake` provenance). Behavior
mode returns `{ "state"?: object, "action"?: object, "actions"?: object[],
"events"?: [{ "name": "token", "payload"?: json }] }` with 64-entry caps.
Executors are stateless/deterministic and have no DOM, Node, filesystem, IPC,
or network access beyond declared mediated capabilities.

See `tests/fixtures/plugin-motion-example.ts` for a complete manifest
contribution and pure executor demonstrating the request/response contract.

## Canvas projection file viewers

`PluginManifest.contributes.fileViewers` (and `extensions.fileViewers`) accepts
`panelKind: "canvas-projection"` with an optional bounded `projection`
descriptor:

- `method` (default `"canvas.project"`), `timeoutMs` (default 10000, max 30000),
  `maxPayloadBytes` (max 16 MiB). The viewer declares safe extensions/MIME types
  and `readOnly` behavior like other file viewers.
- Host `PluginLifecycleManager.projectCanvasFileViewer(pluginId, viewerId,
request)` enforces active contributions, `ui:panel` (and `vault:read` when the
  plugin declares/uses source access), `allowedSourceRefIds` confinement,
  capability grants/policy/air-gap rules, bounded 4 MiB source content, bounded
  params, timeout, and payload limits.
- The isolated runtime receives `{ viewerId, source: { path, relativePath?,
extension, mimeType?, contentText?, contentBase64?, sourceSha256 }, params }`
  and must return `{ document, warnings? }` where `document` is a `.kvcanvas`
  object (no plugin-supplied host-managed `kveria.linkedView` metadata, no raw
  HTML/CSS/JS). The host validates via `@kveria/canvas/core` and desktop IPC
  (`kveria:plugin:projectCanvas`) attaches trusted linked/snapshot metadata.
- Desktop workbench resolves matching files to a generic read-only projected
  `CanvasPanel` surface with explicit refresh/snapshot actions and localized
  stale/missing/plugin/projection diagnostics. See
  `tests/fixtures/plugin-canvas-projection-example.ts` for a minimal generic
  node-graph executor.

## Safe token-only desktop theme contributions

`PluginManifest.contributes.themes` (and the `extensions.themes` alias) declares
declarative desktop appearance themes validated by
`validatePluginThemesContribution()` / `validatePluginThemeContribution()` /
`validatePluginThemeTokens()` from `@kveria/plugin-sdk/src/themes.ts`:

- A manifest declaring non-empty `themes` MUST declare the new canonical
  `ui:theme` capability in `manifest.capabilities`; effective grants still
  require an explicit Profile `allow` that Vault overrides may only narrow.
- Contribution fields are closed: `id`, `name`, optional `description`,
  `appearance: "light" | "dark" | "both"`, `light?`, `dark?`, optional
  `editorSyntax?: { light?, dark? }`, optional `author`, and optional `status`.
  Light/dark completeness is enforced per appearance (`light` requires only
  `light`, `dark` requires only `dark`, `both` requires both).
- Semantic tokens are closed and bounded: `surfaces`
  (`window`/`panel`/`canvas`/`elevated`/`hover`/`active`), `text`
  (`primary`/`secondary`/`muted`/`inverse`/`accent`), `borders`
  (`subtle`/`strong`/`focus`), `accent`
  (`primary`/`hover`/`active`/`container`/`onContainer`), `status` `fg`/`bg` for
  `success`/`warning`/`danger`/`info`, `effects` (`shadowStrength` `0..1`,
  `focusRingWidth` `1..4`, `focusRingOpacity` `0.2..1`), `radiusScale` `0..2`,
  `densityScale` `0.75..1.5`, `fontFamilies` allowlisted to
  `system|sans|serif|mono|rounded`, and `motionDurationScale` `0..2`.
- Colors accept ONLY bounded `#hex` (3/4/6/8), `rgb()`, `rgba()`, or `oklch()`
  forms. Raw CSS, selectors, at-rules, URLs, `var()`, `calc()`, expressions,
  named colors, external fonts/assets, HTML/scripts, prototype keys, and unknown
  keys are rejected. WCAG contrast checks validate text/surface contexts,
  inverse-on-accent, on-container, accent/focus UI contrast, and status pairs.
- Limits: at most 32 themes per plugin, bounded id/name/description/author/color
  lengths, and serialized token byte budgets.
- `compilePluginThemeToHostVariables(theme, { mode, reducedMotion? })` maps
  validated tokens onto existing host semantic CSS custom properties
  (`--md-*`, `--surface-*`, `--status-*`, radii/fonts/spacing/motion/syntax)
  without arbitrary CSS; `reducedMotion: true` forces `--kveria-motion-scale: 0`.
- Selection helpers use canonical persisted ids
  `plugin:<pluginId>:<themeId>` (`formatPluginThemeSelectionId`,
  `parsePluginThemeSelectionId`, `resolvePluginThemeSelection`,
  `resolvePluginThemeMode`). The host exposes active validated themes only when
  the plugin is active and effectively granted `ui:theme` (deny/prompt fetch no
  theme; disable/revoke/uninstall/Vault switch/upgrade removes it immediately);
  the desktop falls back to the built-in Profile theme with a localized warning
  when a persisted selection is missing or invalid.
