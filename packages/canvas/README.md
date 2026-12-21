# `@kveria/canvas`

Browser-safe `.kvcanvas` document core, typed Canvas node extension registry,
three-tier renderer contract, and hybrid Canvas Panel for Kveria.

## Boundaries

- `@kveria/canvas/core` (headless entry) contains zero React, DOM, Electron, or
  Node-only imports. It owns strict document validation, migrations,
  forward-compatible preservation of unknown node types/fields/extensions,
  deterministic command/history snapshots, Ink outline generation
  (`perfect-freehand` wrapper), hit-testing/lasso geometry, vector export hooks,
  structured Agent annotation contracts, typed node definitions/registry,
  deterministic node data migrations, export capability checks, and the pure
  sandboxed-renderer postMessage bridge state machine.
- `@kveria/canvas` (main entry) adds the hybrid React Canvas Panel: React Flow
  (`@xyflow/react`) DOM nodes/SVG edges + a per-panel VectoJS `CanvasSurface`
  layer (`@kveria/canvas-surface`) for theme background, Ink rendering, and
  selection HUD, synchronized through one shared `CanvasViewport`, plus the
  host-provided declarative and sandboxed renderer components.
- Runtime state (viewport transient transform, active tool, drag, lasso draft)
  never persists into `.kvcanvas`; persisted documents remain deterministic.
- Ink strokes store raw world-space points only. Derived outlines are
  regenerated deterministically at render/export time.

## Validation & Limits

`.kvcanvas` schema v2 (`CANVAS_SCHEMA_VERSION = 2`) adds an optional motion
`timeline` (`fps`, `durationMs`, `loop`, optional raster dimensions/background,
motion tracks/keyframes/easing/markers) and the built-in `generator` node type.
Legacy v1 payloads migrate to v2 on parse preserving all unknown fields.

`CANVAS_LIMITS` bounds file bytes (16 MiB), node/edge/layer/resource counts,
strokes, points per stroke, total stroke points/bytes, IDs, coordinates, text
sizes, colors, safe Vault-relative resource paths, and extension JSON shapes.
`CANVAS_MOTION_LIMITS` bounds timeline tracks/keyframes/markers, generator
counts, DSL program size/steps/depth/loop iterations and generator output
counts/bytes. `CANVAS_ACTOR_LIMITS` bounds actor controls/tags, behavior DSL
program/steps/depth/loops, actor state/world/event/patch bytes, per-tick
action/event caps, sequence depth/total actions, external action log capacity,
simulation ticks, pending effects and retained diagnostics.
Prototype-pollution keys, control characters, arbitrary HTML/scripts,
`javascript:` URLs, absolute host paths, traversal, and symlink escapes fail
closed.

## Motion Timeline & Generator DSL

- `evaluateCanvasMotion(document, timeMs, { pluginOutputs? })` deterministically
  clamps time, interpolates numeric/color/boolean tracks (including edge
  `drawProgress`, node rotation/scale/visible, stroke `drawProgress`, layers and
  camera), runs live `generator` nodes (safe DSL or validated plugin outputs)
  and returns a derived frame document without mutating canonical input.
- `generator-dsl.ts` implements the bounded pure-TypeScript `kveria-motion-dsl`
  v1 parser/interpreter (`emit.node/edge/stroke/track`, deterministic seeded
  PRNG/noise, colors, math builtins, no `eval`/`new Function`/host globals).
- Generator outputs carry `extensions["kveria.generated"]` provenance. Undoable
  `generator/bake` adds baked outputs/provenance and merges emitted tracks into
  the timeline (auto-creating a deterministic timeline when needed);
  `generator/clear` removes only that generator's outputs/tracks.
- `timeline/replace` validates and updates or removes the document timeline.

### Playback, timeline UI & generator controls

- `CanvasMotionPlayer` (`@kveria/canvas/core`, browser-safe, no rAF/DOM)
  exposes `play/pause/toggle/seek/tick(deltaMs)/setSpeed/setLoop/syncFromDocument/getState/subscribe/dispose`.
  Playback is deterministic: ticks advance only while playing, wrap modulo
  duration when `loop` is enabled, otherwise stop at `durationMs`; speed is
  clamped to `[0.1, 4]`; playback state is ephemeral and never persisted.
- `CanvasPanel` renders a timeline dock whenever a timeline or generator node
  exists and offers `Initialize timeline` (`kveria-canvas-timeline-init`) for
  documents without one. The dock drives `CanvasMotionPlayer` from
  `requestAnimationFrame` (stopped on pause/unmount), supports play/pause,
  frame stepping, scrubbing, fps/duration/loop edits, speed control and
  target/property/value/easing keyframe editing. All document edits flow
  through `timeline/replace` so undo/redo/dirty tracking stay canonical.
  `prefers-reduced-motion` never autoplays.
- Timeline/keyframe editing helpers (`motion-timeline.ts`) keep tracks unique
  per `(target, property)`, keyframes strictly time-sorted with globally unique
  ids, validate values/easings, and trim keyframes/markers when duration
  shrinks.
- `CanvasRuntime.setMotionFrame(frame | null)` holds a transient derived frame
  (`evaluateCanvasMotion`) used by `getRenderableDocument()` /
  `getRenderableStrokes()` without mutating the canonical document or history.
  React Flow nodes/edges rebuild from the derived document each frame: derived
  node rotation/scale/opacity/visibility apply to trusted/declarative/sandboxed
  cards, edge `drawProgress` uses normalized SVG `pathLength` + dash preview,
  Ink strokes render deterministic partial outlines
  (`sliceCanvasStrokePoints`/`computePartialStrokeOutline`), layers apply
  opacity/visibility, and camera tracks preview on the runtime viewport without
  touching the persisted document. Live generated content is non-draggable,
  non-editable, marked with a generated badge, and hidden when absent from the
  derived frame.
- Selecting a `generator` node opens an inspector for title/engine/mode/seed,
  DSL program editing, `Run & Bake` (`generator/bake`), `Clear Output`
  (`generator/clear`) and status/diagnostics. Adding a generator creates a
  deterministic default timeline when none exists.
- Optional `CanvasPanel` prop `motionHost: CanvasPluginMotionHost`
  (`packages/canvas/src/plugin-motion-host.ts`, exported from
  `@kveria/canvas/core`) supplies flat plugin motion descriptors
  (`normalizeCanvasPluginMotionDescriptors` accepts catalog entries too) and a
  bounded `invoke`/`invokePluginMotionNode` callback. Live plugin generators
  (`engine: "plugin"`, `mode: "live"`) resolve descriptors by
  `(pluginId, nodeType, typeVersion)` and role, request outputs
  asynchronously with per-node single in-flight coalescing, cache by
  node/config/seed/time signature, throttle to `maxCallsPerSecond`, ignore
  stale responses after config/node/plugin changes, and feed validated outputs
  to `evaluateCanvasMotion(..., { pluginOutputs })`. Missing descriptors,
  role mismatches, denied/invalid/timed-out calls remove live output and
  surface generator diagnostics without crashing the panel/playback.
- Plugin-engine `Run & Bake` invokes the sandboxed host once at the current
  playhead, normalizes/bakes through `generator/bake` with `plugin` provenance,
  and `Clear Output` removes baked/live generated elements. The inspector shows
  the resolved descriptor label/description/status and renders schema-driven
  bounded config fields (text/textarea/number/integer/boolean/select/JSON)
  that update `node.data.config` through undoable `node/update` commands; when
  no host/descriptor is available it fails closed with a localized status.
  All plugin errors/status/field labels and validation hints ship in `en` and
  `zh-CN`. Desktop workbench wiring passes `motionHost` from
  `activePluginContributions.motionNodes` through the validated
  `kveria:plugin:invokeMotionNode` IPC/preload bridge.
- Timeline/generator labels, tooltips, status and validation errors ship in
  both `en` and `zh-CN` dictionaries in `packages/canvas/src/i18n.ts`.

### Motion export (single-frame, animated SVG, WebM)

- `CanvasExportRequest` adds `timeMs` (single-frame SVG/PNG time), `frameRate`
  (`1..60`, default timeline fps clamped) and `durationMs` (default timeline
  duration, clamped to 120 s for video). `CANVAS_EXPORT_LIMITS` bounds animated
  SVG to 300 frames / 16 MiB and video to 120 s / 60 fps / 1800 frames /
  64 MiB with bounded bitrate (`resolveCanvasVideoBitrate`).
- Single-frame `svg`, `png`, `pdf` and `html` exports evaluate
  `evaluateCanvasMotion(document, timeMs)` and honor derived motion-frame node
  rotation/scale/hidden/opacity/fill/stroke/textColor/fontSize, edge and stroke
  `drawProgress`/opacity/width, layer opacity/visibility and live generators.
- `animated-svg` exports deterministic self-contained sanitized SVG (no
  scripts/foreignObject/handlers/hrefs/`url()`), with per-frame vector groups
  evaluated at fixed timestamps and toggled by generated CSS keyframes, honoring
  `timeline.loop` (infinite vs one-shot + final-frame
  hold). Without a timeline or explicit duration it renders a single frame with
  an explicit warning. `exportCanvasDocumentSync` supports `animated-svg`.
- `video` renders fixed `i * 1e6 / fps` timestamps through the shared Canvas2D
  scene renderer and WebCodecs `VideoEncoder` (VP8 preferred, VP9 fallback),
  then muxes with the pure TypeScript EBML/WebM muxer (`muxWebM`, testable with
  injected fake frames/encoders). Encoded chunks are copied immediately, output
  is base64 with `.webm` / `video/webm`, and missing Canvas2D/WebCodecs support
  fails closed with `RASTER_UNAVAILABLE`.
- The export dialog exposes format labels/options in `en` and `zh-CN`, including
  single-frame time (seconds) and animated/video frame rate/duration, preview
  busy/error/warning handling, and correct `.svg`/`.webm` names/extensions.
- Electron IPC validates `animated-svg` with the same SVG sanitization rules and
  `video` as base64 WebM (EBML magic `1A 45 DF A3`, `webm` DocType, Segment
  element, 64 MiB binary/base64 bounds); workbench export preserves source
  `.kvcanvas` files and collision-safe naming.

### Static PDF/HTML snapshots and editable diagram exports

- `pdf` produces a deterministic single-page PDF 1.7 vector snapshot (standard
  Helvetica fonts, node cards, labels, edges, Ink outline polygons and optional
  background). Output is ASCII-escaped, bounded by
  `CANVAS_EXPORT_LIMITS.maxPdfPageDimensionPt` (14400 pt, scaling down with an
  explicit warning) and `maxPdfBytes` (16 MiB), embeds `/KveriaSourceFormat
(.kvcanvas)`, `/KveriaExportFormat (pdf)` and `/KveriaFidelity (snapshot)`
  metadata, replaces characters outside the built-in font encoding with `?`
  (with a warning) and reports static-snapshot/resource-flattening warnings.
- `html` produces a self-contained `<!DOCTYPE html>` static snapshot with an
  inline sanitized SVG scene, `default-src 'none'` CSP meta tag, `.kvcanvas`
  fidelity `<meta>`/`data-kveria-*` metadata and an accessible text outline.
  All text is escaped/redacted, unsafe URLs and host paths never reach output,
  and output is bounded by `maxHtmlBytes` (8 MiB) plus the SVG dimension limit.
  Interactive controls, timelines, actor state and editor state are reported as
  omitted with explicit warnings.
- `excalidraw` produces deterministic Excalidraw JSON (`type: "excalidraw"`,
  version 2) with editable rectangle/text elements, arrows for edges and
  polyline elements for Ink strokes, plus a top-level `kveria` metadata object
  (`sourceFormat: ".kvcanvas"`, schema version, document id, fidelity). Unknown
  or non-capability nodes are skipped and recorded in `skippedNodes` with
  warnings; layers, motion, actor controls and resource bindings are flattened
  with warnings. Bounded by `maxExcalidrawElements` (10000) and
  `maxExcalidrawBytes` (8 MiB).
- `drawio` produces deterministic `mxfile` XML with escaped `html=0` vertex and
  edge cells, root `data-kveria-*` `.kvcanvas` fidelity metadata, skipped-node
  reporting and explicit Ink-omission warnings. Bounded by `maxDrawioCells`
  (5000) and `maxDrawioBytes` (8 MiB).
- All four formats support canvas/selection scope, theme/background options,
  deterministic output, `exportCanvasDocumentSync`, localized `en`/`zh-CN`
  export dialog labels, shared Agent/Local MCP `canvas_export` tool schemas and
  Electron IPC content validation (sanitized HTML/XML/JSON checks, PDF header
  and trailer checks, UTF-8 encoding).

## Actor / Entity Layer

- No schema bump: `extensions["kveria.actorWorld"]` (`CanvasActorWorldConfig`,
  `schemaVersion: 1`: `tickRate` 1..60, `variables`, `maxActionsPerTick`,
  `maxEventsPerTick`) and node `extensions["kveria.actor"]`
  (`CanvasActorConfig`, `schemaVersion: 1`: `enabled`, `tags`, bounded `state`,
  `lifecycle: { spawnAtMs?, despawnAtMs? }`, `behavior` DSL/plugin descriptor,
  `controls: { id, label, kind?, action, stateVariable? }[]`) are strictly
  validated on load/save while preserving unknown fields; documents without
  actor extensions stay unchanged. Actor configs never persist runtime state.
- Closed declarative `CanvasActorAction` union (no code/document mutations):
  `node.show/hide/toggle/setProperty/setData/clearOverride`,
  `group.expand/collapse/toggle`, `timeline.play/pause/toggle/seek/gotoFrame`,
  `world.set/toggle/increment`, `event.emit`, `generator.rerun`,
  `camera.focus`, and bounded `sequence` (depth 4, length 16, 512 total).
  `validateCanvasActorAction`/`normalizeCanvasActorAction` enforce closed
  fields, property/value bounds, safe names/JSON payloads and target references
  (`"self"` or existing node/group/generator ids).
- `kveria-behavior-dsl` v1 (`actor-behavior-dsl.ts`) reuses the shared bounded
  safe-script engine (`script-engine.ts`) with predeclared read-only `self`
  (`{ id, type, typeVersion, x, y, width, height, data, state, tags }`),
  read-only `world`/`events`, mutable bounded `state`, `timeMs`, `timeSec`,
  `frame`, `fps`, `durationMs`, `dtMs`, `seed`, `PI`, `TAU`, pure
  math/color/seeded PRNG/noise/string builtins, and `emit.action(action)` /
  `emit.event(name, payload?)`. Exports `parseCanvasBehaviorProgram`,
  `executeCanvasBehaviorProgram` and `normalizeCanvasBehaviorResult` with
  structured `ACTOR_*` diagnostics, deterministic usage counters and fail-closed
  state/action/event bounds.
- Browser-safe deterministic `CanvasActorWorld` / `createCanvasActorWorld`
  (exported from `@kveria/canvas/core`) simulates fixed quantized ticks
  (`1000/tickRate`), deterministic actor id order, lifecycle/enabled hidden
  gating, base `evaluateCanvasMotion` frames, plugin generator/behavior output
  maps (missing/invalid plugin outputs fail closed with diagnostics), per-actor
  state/world variables, event inbox delivered next tick, bounded FIFO action
  processing (per-tick caps including nested sequences), persistent runtime
  node/group/data/visibility/rotation/scale/style overrides, external action
  log and timeline/camera/generator host effects. Methods:
  `step()`, `advanceTo(timeMs)` (backward seeks reset and replay ticks + logged
  actions deterministically), `evaluateFrame()` (`CanvasActorFrame` extending
  `CanvasMotionFrame` with `actorDiagnostics`/`actorEffects`),
  `dispatchAction(action, { sourceNodeId?, source?, atTimeMs? })` (atomic
  structured `{ ok, applied, appliedCount, effects, error? }`),
  `drainEffects()`, `reset()`, `getStateSnapshot()`, `subscribe(listener)`,
  `dispose()`. Runtime state is ephemeral; the canonical document is never
  mutated and no wall clock/random/host I/O is used in simulation.
- Undoable commands `actor/set { nodeId, actor: CanvasActorConfig | null }` and
  `actor-world/set { config: CanvasActorWorldConfig | null }` validate and diff
  through `CanvasCommandHistory`; builders create configs/behaviors/controls.
  `kveria.canvas.bridge.v1` adds capability/method `action.dispatch` accepting
  only validated declarative action payloads and returning a bounded host
  result summary (host callback `dispatchAction(action)`).
- Exports `CANVAS_ACTOR_LIMITS` (`@kveria/canvas/core`), actor extension keys
  and behavior DSL constants (`CANVAS_BEHAVIOR_DSL_LANGUAGE` =
  `"kveria-behavior-dsl"`, v1).
- Actor UI and interaction controls (KVR-0110): `CanvasPanel` switches to a
  persistent `CanvasActorWorld` whenever `extensions["kveria.actorWorld"]` or
  any node `extensions["kveria.actor"]` exists (otherwise stateless
  `evaluateCanvasMotion` is unchanged). Playback/scrub/step advance the world
  deterministically to quantized ticks, backward seeks replay from zero, the
  debug panel reset control resets runtime state without dirtying the document,
  and document reloads replace the world. Ordered host effects are drained with
  a loop guard: timeline effects drive `CanvasMotionPlayer` (play/pause/toggle/
  seek/gotoFrame within bounds), camera effects focus/animate the shared
  viewport, and generator rerun invalidates live plugin outputs and re-evaluates
  DSL generators. Runtime diagnostics/errors are bounded and shown in the
  debug panel; invalid actions fail closed.
- Any node can declare actor controls in `extensions["kveria.actor"].controls`
  (accessible buttons/toggles with stable `kveria-canvas-node-control-*` ids,
  `aria-pressed` bound to `stateVariable` world booleans or toggle state,
  `nodrag nowheel nopan`, disabled read-only/inactive). Clicking dispatches the
  validated action through the active world with `sourceNodeId` resolution and
  processes returned effects/announcements. A new built-in trusted `control`
  node type (`builtin:control`, data `{ title, text? }`, markdown/svg/html/png
  export capabilities) ships with a toolbar add button and default actor
  extension containing an `event.emit` control.
- Selected-node actor inspector (`kveria-canvas-actor-inspector`) edits
  enabled/tags/initial state JSON/lifecycle/behavior (none, behavior DSL
  program/seed with parse diagnostics, or plugin descriptor + schema-driven
  config fields) and a strict form-based control action builder; parse and
  command validation happen before commit with localized EN/zh-CN errors and
  every edit flows through undoable `actor/set` or `actor-world/set`. The actor
  world debug panel (`kveria-canvas-actor-panel`) edits tick rate, world
  variables and per-tick action/event bounds, previews bounded runtime state
  JSON and diagnostics, and resets runtime.
- Plugin behavior nodes (role `behavior`/`both`) resolve through the same
  `motionHost`/IPC bridge in `mode: "behavior"` per active actor/tick with
  bounded caching, rate limiting, stale-request guards and fail-closed
  diagnostics; `CanvasActorWorld` accepts a synchronous per-tick
  `pluginBehaviorResolver` context plus `pluginOutputsResolver` so live inputs
  stay deterministic.
- Motion export (`svg`/`png` single frames, `animated-svg` and WebM video) uses
  `createCanvasFrameEvaluator`, which replays a deterministic `CanvasActorWorld`
  from tick 0 when actor configuration exists (no external actions) so runtime
  behavior state/overrides apply per exported frame; headless plugin outputs
  remain fail-closed with warnings.
- Sandboxed renderer capability `action.dispatch` is aligned through
  `@kveria/plugin-sdk`, `@kveria/plugin-host` parser/types and manifest
  validation; `CanvasPanel` wires `CanvasSandboxHostOptions.dispatchAction`
  to the active world with bounded result summaries and read-only denial.

## Node Extension SDK

### Typed definition contract

`CanvasNodeDefinition` (exported from `@kveria/canvas/core`) declares:

- `type` + `typeVersion`, localized `label`/`description` (`en` + optional
  `zh-CN`), `category`, `icon`, `status`
- typed `inputs`/`outputs` ports (`id`, `dataType`, `multiple`, `required`) with
  `validateCanvasNodePorts` and `canConnectCanvasNodePorts`
- `configSchema.fields` (`text`, `textarea`, `markdown`, `number`, `integer`,
  `boolean`, `select`, `color`) + `defaultData` + optional runtime
  `validateData` hook
- `renderer` descriptor + trust tier
- `exportCapabilities` (`markdown`, `mermaid`, `svg`, `png`, `html`, `pdf`,
  `json`, `video`, `excalidraw`, `drawio`) with semantic/static/snapshot/stream
  kind and optional serializer id
- `agentDescription`, `agentReadableFields`, `agentWritableFields`
- `migrations` (declarative field renames/defaults/removals plus optional bundled
  transform hooks), `styleDefaults`, and `layoutHints`

`CanvasNodeRegistry` is deterministic and offline:

- `register`/`registerMany` validate every definition and reject invalid,
  unsafe, duplicate, or over-limit registrations.
- `resolve(type, typeVersion)` resolves exact versions; `resolveNode(node)`
  migrates older persisted versions when a complete migration chain exists and
  otherwise preserves unknown types/newer versions as safe localized
  placeholders.
- `list()` is sorted deterministically; `getAgentCatalog()` exposes
  Agent-readable fields without renderer internals; `resolveExportCapabilities`
  and `assertExportSupported` emit explicit warnings/errors.
- Built-in nodes (`note`, `vault-note`, `file`, `image`, `visual-reference`,
  `evidence`, `group`) register through the same contract as trusted bundled
  renderers in `getDefaultCanvasNodeRegistry()`.

### Three trust tiers

1. **Declarative / allowlisted (default for community plugins)**:
   `renderer.tier = "declarative"` selects a host-provided safe React view
   (`form`, `table`, `markdown`, `image`, `key-value`, `controls`). No plugin
   JavaScript, raw HTML, or `dangerouslySetInnerHTML` is injected. Inputs update
   data only through host document commands. Markdown is rendered as React text
   nodes; images only allow host-resolved `kveria-media://` URLs.
2. **Trusted bundled React nodes**: `renderer.tier = "trusted"` with
   `bundled: true` is reserved for host-compiled core/official components
   referenced by allowlisted `componentId`. Plugin manifests cannot declare
   this tier. Bundled nodes use the host callback context (never raw IPC or
   Electron) and run under strict CSP.
3. **Sandboxed UI renderers**: `renderer.tier = "sandboxed"` pins a safe
   relative `.html` entry plus a 64-character SHA-256 checksum and optional
   capability grants. The host mounts an isolated
   `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` without
   `allow-same-origin`, `allow-forms`, `allow-top-navigation`, or remote assets.
   Desktop hosts mount the entry through the dedicated `kveria-plugin-asset://`
   custom scheme (never `srcDoc`), which gives the iframe its own strict CSP
   while keeping the desktop window CSP at `script-src 'self'`.
   The renderer gets an opaque origin and communicates only via the scoped
   postMessage/JSON-RPC channel `kveria.canvas.bridge.v1` implemented by
   `CanvasSandboxBridge`:
   - validates origin (`null` opaque origin), source window identity, channel,
     opaque session id, request id, method allowlist, safe JSON params, depth
     and UTF-8 payload byte caps, message rate limit, and forbidden prototype
     keys
   - enforces per-method capability grants (`node.read`, `node.write`,
     `vault.read`, `vault.write`, `media.read`, `approval.request`,
     `export.request`, `action.dispatch`); denied requests never reach host
     callbacks
   - host-mediated `node.get`, `node.update`, `vault.read` (safe Vault-relative
     paths only; host callback decides scope), `media.resolve` (must return a
     scoped `kveria-media://` URL), `approval.request`, `export.request`, and
     bounded `action.dispatch` (validated declarative actor actions only)
   - per-request timeout, handler error sanitization, renderer error/ready
     events, reload fallback, and disposal/lifecycle teardown
   - cannot access parent DOM, `window.kveria`, `ipcRenderer`, Node/Electron
     globals, localStorage, or other nodes/credentials/arbitrary paths.

### Plugin manifest contributions

`@kveria/plugin-sdk` and `@kveria/plugin-host` validate
`contributes.canvasNodes` (and the `extensions.canvasNodes` alias) with full
parity: safe node type reservation (bundled types cannot be overridden),
localized labels, typed ports, declarative config schema, safe JSON defaults,
declarative or sandboxed renderer only (no inline HTML/script/code/src/url,
relative `.html` entry, pinned SHA-256, bounded timeout/payload/rate),
export/Agent/migration metadata, and manifest capability alignment
(`ui:panel` required; `vault.read`/`vault.write`/`media.read` require matching
manifest capabilities). Active definitions appear in
`getActiveContributions().canvasNodes` and are removed immediately on hot
disable, revocation, Vault switch, or uninstall.

### Runtime workbench wiring

- `@kveria/canvas/core` exports the browser-safe adapter
  `createCanvasNodeDefinitionFromPluginContribution(entry)` and registry
  composer `createCanvasNodeRegistryFromPluginContributions(entries, options?)`
  returning `{ registry, definitions, registrations, diagnostics }`. The
  adapter maps localized `en`/`zh-CN` labels, typed ports, config schema fields
  and options, safe `defaultData`, declarative/sandboxed renderer descriptors,
  export/Agent metadata, declarative migrations, style/layout hints and status,
  then validates through `validateCanvasNodeDefinition`.
- Reserved built-in types, `trusted` tiers, executable migration `transform`
  fields and invalid entries are rejected without throwing. Sandboxed
  capabilities are intersected with the plugin's effective `grantedCapabilities`
  (`ui:panel` for node/approval/export/action, `vault:read` for vault/media
  reads, `vault:write` for vault writes). Entries are processed in deterministic
  `pluginId`, node type/version order; conflicts with bundled or already
  registered definitions are skipped with deterministic diagnostics; the global
  singleton registry is never mutated.
- The desktop workbench composes this registry from the typed
  `activePluginContributions.canvasNodes` catalog and passes
  `nodeRegistry`/`sandboxHost`/`resolveMediaUrl` to every `CanvasPanel` surface
  (normal workbench, plugin canvas-projection, linked views and floating
  windows). Catalog refresh after enable/disable/revoke/Vault switch replaces
  the memoized registry immediately; disabled or unavailable plugin nodes fall
  back to the existing localized unknown-node placeholder.
- Desktop IPC validates the active Canvas node catalog through the canonical
  plugin-host parser (`validatePluginCanvasNodeCatalog`), requires a `ui:panel`
  grant, bounds entry counts and fails closed to `canvasNodes: []` on invalid
  payloads. `kveria:plugin:readCanvasNodeRenderer` resolves the canonical
  `kveria-plugin-asset://<pluginId>/<encodedNodeType>/<typeVersion>/<entry>`
  URL only for an active sandboxed contribution with `ui:panel`, a matching
  installed record version, a safe relative `.html` entry, package-confined
  files, bounded 512 KiB bytes, and matching descriptor + package checksums.
  The sandboxed iframe mounts that scheme URL and executes its renderer script
  under the strict desktop CSP without `unsafe-inline`, without
  `allow-same-origin`, and without relaxing desktop `script-src 'self'` (only
  `frame-src 'self' kveria-plugin-asset:` is added). Host `vault.read` and
  `media.resolve` callbacks require descriptor capabilities plus plugin grants,
  enforce active Vault scope and `allowedSourceRefIds` confinement;
  `approval.request`/`export.request` fail closed with `METHOD_UNAVAILABLE`;
  `action.dispatch` remains wired through `CanvasPanel`.
- **Plugin asset scheme security model**: Electron registers
  `kveria-plugin-asset` as a standard secure scheme before `app.whenReady()`.
  Every request is re-resolved against active contributions, so hot
  disable/revoke/uninstall/Vault switch immediately denies subsequent asset
  loads while the Canvas Panel falls back to the localized unknown-node
  placeholder. The handler rejects foreign schemes, credentials, ports,
  queries/fragments, encoded or raw dot-segment traversal, empty segments,
  symlinks, non-regular files, path escapes outside `realpath(installDir)`,
  package metadata files, non-allowlisted extensions, and files missing from
  the package's `CHECKSUMS.sha256`. `CHECKSUMS.sha256` itself must match the
  installed lockfile digest, every asset must match its package checksum, the
  declared entry must also match `renderer.sha256`, and every asset is bounded
  to 512 KiB with `O_NOFOLLOW` bounded reads.
  The entry HTML receives its own strict CSP: `default-src 'none'`,
  `script-src kveria-plugin-asset://<pluginId>/<nodeType>/<typeVersion>/` plus
  `'sha256-...'` hashes computed only from inline `<script>` blocks in the
  verified entry, `style-src` with the same scope plus verified inline
  `<style>` hashes, scoped `img-src`/`font-src`/`media-src` (with
  `kveria-media:` where applicable), `connect-src 'none'`, `worker-src 'none'`,
  `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, and no
  `'unsafe-inline'`/`'unsafe-eval'` or remote origins. Subresources (relative
  JS/CSS/images/fonts) are served with `nosniff`, no-store, no-referrer,
  `default-src 'none'; sandbox`, CORS enabled for module/font fetches, and SVG
  sanitization. The iframe remains `sandbox="allow-scripts"` with an opaque
  `"null"` origin; the bridge still pins `event.source` to that iframe window
  and requires the session/capability envelope. The desktop response header
  hook preserves the scheme-specific CSP instead of replacing it with
  `DEFAULT_DESKTOP_CSP`.

### Authoring guide & examples

- Declarative node pack: declare `contributes.canvasNodes` with
  `configSchema.fields`, `defaultData`, `renderer: { tier: "declarative", view:
"form", fields: [...] }`, `exportCapabilities`, and `agentDescription`. Do
  not include any HTML/JS strings.
- Trusted bundled node: implement a host React component in the app bundle and
  register a definition with `renderer: { tier: "trusted", componentId:
"...", bundled: true }` in the host registry. Third-party manifests cannot
  request this tier.
- Sandboxed renderer: ship `ui/board.html` + relative JS/CSS/image assets
  inside the plugin package (all files are pinned by `.kvpkg`
  `CHECKSUMS.sha256`; the entry is additionally pinned by `renderer.sha256`),
  declare `renderer: { tier: "sandboxed", entry: "ui/board.html",
sha256: "<64 hex>", capabilities: ["node.read", "node.write", ...],
timeoutMs, maxPayloadBytes, maxMessagesPerSecond }`, and communicate only
  with the host bridge. Inline `<script>`/`<style>` blocks are allowed in the
  verified entry via exact CSP hashes; keep them inline or reference package
  assets with relative paths (`./board.js`, `./styles.css`, never `/...`,
  `../`, `http(s)://`, `data:` scripts, `eval`, inline event handlers, or
  `fetch`). The entry runs under the scheme-scoped CSP described above and
  cannot escape its plugin node path. Bridge example:

```ts
window.parent.postMessage(
  {
    channel: "kveria.canvas.bridge.v1",
    kind: "request",
    session, // from host "init" event
    id: "req-1",
    method: "node.update",
    params: { patch: { title: "Roadmap" } },
  },
  "*",
);
```

Listen for `{ kind: "response", id, ok, result | error }` and host
`{ kind: "event", event: "init" | "node.updated" }` messages. Never rely on
`window.parent.document`, `window.kveria`, `ipcRenderer`, `fetch`, remote
scripts/CSS/images, or inline event handler attributes.

### Interaction, performance, accessibility & export contract

- All interactive DOM/iframe controls carry `nodrag nowheel nopan` classes and
  stop keyboard events as needed so React Flow pan/drag/zoom/selection do not
  conflict. Layout changes map to undoable document commands; renderers never
  mutate local-only document state. Test IDs and drag grips stay stable.
- Performance: React Flow uses `onlyRenderVisibleElements` culling by default,
  heavy declarative/sandboxed bodies simplify at low zoom (`lodThreshold`,
  default `0.35`), sandboxed iframes are capped per canvas
  (`maxIframesPerCanvas = 8`), and the registry bounds definitions, ports,
  config fields, migrations, and payload sizes.
- Accessibility/i18n: semantic ARIA roles/labels on cards, forms, tables,
  iframes, fallbacks and reload buttons; keyboard-focusable controls without
  traps; `en` and `zh-CN` strings live in `packages/canvas/src/i18n.ts`.
- Security: strict CSP compatibility, no unhashed inline scripts (desktop host
  UI keeps `script-src 'self'`; verified sandbox entries use the scoped
  `kveria-plugin-asset://` scheme plus exact SHA-256 hashes for inline
  `<script>`/`<style>` blocks), no `dangerouslySetInnerHTML`, plain-text
  Markdown rendering, allowlisted colors and media URIs, zero remote assets by
  default, and no secrets/paths sent to sandboxed renderers unless host policy
  grants a mediated callback.
- Export: renderers never own semantic export. Node definitions declare
  `exportCapabilities`; host serializers call
  `registry.resolveExportCapabilities(document, format)` (or
  `assertExportSupported` for strict flows) and surface explicit warnings for
  unsupported/unknown nodes instead of dropping them silently. Built-in
  adapters cover lossless `.kvcanvas`, JSON Canvas `.canvas`, sanitized
  Markdown outlines, Mermaid `.mmd`/Markdown-fence flowcharts, deterministic
  SVG snapshots, animated SVG frame animations, local
  Canvas2D/OffscreenCanvas PNG snapshots (1x/2x), deterministic single-page
  vector PDF snapshots, self-contained CSP-locked script-free HTML snapshots,
  editable Excalidraw JSON documents, Draw.io XML diagrams and WebCodecs/EBML
  WebM video exports (VP8/VP9) including Ink stroke outlines and motion-frame
  transforms. Visual exports render unknown/custom renderers as labeled
  placeholders; semantic exports emit placeholders or explicit skipped-node
  reports. All exports are local-only, bounded, sanitized, and deterministic;
  selection scope (`canvas`/`selection`) is validated before writing.
  Export/import save flows use validated Electron IPC (`exportCanvas`,
  `importCanvas`) with sender-origin guards, Vault path confinement,
  symlink/traversal rejection, read-only SourceRef rejection, collision-safe
  naming, per-format size limits, and source `.kvcanvas` preservation.
  `CANVAS_PLANNED_EXPORT_FORMATS` is now empty; all four formerly planned
  formats are implemented built-in adapters with `.kvcanvas` fidelity metadata
  embedded in their output.

## Agent Tool Protocol

`@kveria/canvas/core` exports a typed, schema-validated Canvas Agent protocol
(`CANVAS_AGENT_TOOL_DESCRIPTORS`, `executeCanvasAgentTool`,
`describeCanvasAgentToolApproval`, `buildCanvasSelectionSummary`,
`serializeCanvasAgentError`) shared by the Built-in Agent host and Kveria Local
MCP for external ACP agents.

### Tool surface

- **Read (`vault:read`, no write approval)**: `canvas_get`,
  `canvas_get_summary`, `canvas_list_nodes` (bounded pagination,
  type/layer/search filters), `canvas_get_selection` (explicit host-supplied
  selection context only; never DOM/host state), `canvas_get_node_details`,
  `canvas_find_path`, `canvas_get_timeline` (bounded fps/duration/loop/markers,
  bounded track/keyframe previews, generator node metadata with DSL parse
  diagnostics and plugin descriptors; never returns full generator programs).
- **Write (`vault:write` + inline approval)**: `canvas_add_nodes`,
  `canvas_update_node`, `canvas_add_edges`, `canvas_remove_nodes`,
  `canvas_remove_edges`, `canvas_group_nodes`, `canvas_auto_layout`,
  `canvas_from_evidence`, `canvas_export`, `canvas_annotate`
  (`highlight|circle|arrow|underline|box` targeting node/edge/region),
  bounded `canvas_add_strokes` (max 16 strokes, 512 points/stroke, 2048 total
  points, allowlisted colors/widths/opacity), `canvas_add_keyframe` (validated
  target/property/time/value/easing through core timeline helpers; creates a
  deterministic 30fps timeline with `durationMs = max(5000, ceil(timeMs))` when
  absent, rejects times outside an existing timeline duration, and applies a
  single undoable `timeline/replace` command) and `canvas_bake_generator`
  (deterministic DSL generator execution returning a single `generator/bake`
  command; plugin generator engines fail closed with `CAPABILITY_DENIED` in
  the core Agent tool path because host plugin bridges are not accessible from
  core tools).
- Every tool validates strict JSON arguments (64 KiB, depth/entry caps, no
  prototype-pollution keys), finite coordinates, registered node types and
  data fields, port compatibility, safe Vault-relative resource/ref paths
  (rejecting traversal, absolute/drive paths, unknown types, oversized
  payloads, arbitrary HTML/JS and `javascript:` URLs), and returns structured
  error codes plus bounded EN/zh-CN localized approval summaries and
  preview/diff counts.
- Writes compile to a single undoable `batch` or command (including
  `timeline/replace` and `generator/bake`) through `CanvasCommandHistory` and
  return changed node/edge/stroke IDs, undo command IDs, SHA-256 metadata,
  warnings and preview counts. Top-level timeline-only updates are reported as
  undoable updates even when the structural node/edge diff is empty. The shared
  Vault store
  (`createVaultCanvasAgentStore` in `@kveria/storage`) enforces SourceRef
  confinement, symlink/traversal rejection, read-only source refusal, atomic
  writes, and optimistic `expectedSha256` conflict handling.
- Agent-created evidence/note nodes preserve `sourceRefId`, relative Vault
  paths, K-5 citation spans and visual anchor references for click-to-jump
  navigation.

### Trust boundaries (Built-in Agent vs. external ACP)

- **Built-in Agent**: host injects the tool suite with the active canvas and
  bounded selection context; every write triggers an inline Option 3A approval
  card with the `[Vault-Confined MCP Tool]` trust badge, preview/diff summary,
  and deny / approve once / allow session decisions. Denying leaves the
  document unchanged; capability-lattice denials fail closed.
- **External ACP agents**: receive the same protocol through Kveria Local MCP
  (`kveria mcp serve`). Read tools obey `vault:read` and SourceRef ACL scope;
  write tools require both `vault:write` ACL and an explicit host approval
  callback (`onCanvasWriteApproval`). The stdio CLI server supplies no
  approval callback and defaults injected ACP sessions to `--read-only`, so
  direct MCP invocation cannot self-approve writes and fails closed with
  `APPROVAL_REQUIRED`. Native ACP host actions remain marked
  `[External Agent Host Access]` on approval cards.

## Generic Linked Canvas Projections

- Top-level `extensions["kveria.linkedView"]` (`schemaVersion: 1`, validated on
  load/save alongside other extensions while future schema versions stay
  preserved read-only) stores `{ mode: "linked" | "snapshot", binding }` where
  `binding` contains `pluginId` (reverse-DNS), `viewerId`, `sourceRefId`, safe
  Vault-relative POSIX `relativePath`, 64-hex `sourceSha256`, bounded safe JSON
  `params`, optional `pluginVersion`, and optional bounded `label`. Unknown
  safe fields inside metadata/binding are forward-preserved.
- `CANVAS_LINKED_VIEW_LIMITS` (exported from `@kveria/canvas/core`) bounds
  params bytes/depth/entries/strings, source bytes (4 MiB), projection payload
  bytes (16 MiB), warnings, labels/paths, and plugin projection RPC
  timeout/payload limits.
- Exported pure helpers: `validateCanvasLinkedViewMetadata`,
  `validateCanvasLinkedViewParams`, `decodeCanvasLinkedViewMetadata`,
  `evaluateCanvasLinkedViewStatus` (deterministic `OK`, `SOURCE_TAMPERED`,
  `MISSING_SOURCE`, `PLUGIN_UNAVAILABLE`, `PROJECTION_UNAVAILABLE` diagnostics
  with linked vs self-contained snapshot semantics), `attachLinkedCanvasView` /
  `createLinkedCanvasProjectionDocument` (replaces any untrusted plugin-supplied
  linked metadata and re-validates the document), and
  `createCanvasLinkedViewSnapshot`.
- `CanvasPanel` accepts optional portable `linkedView` host callbacks/facts and
  `allowRuntimeControlsInReadOnly`. Linked/snapshot documents render a
  localized banner with mode, source/plugin binding, explicit diagnostics,
  **Refresh from source**, **Save snapshot**, and optional **Save linked view**
  actions. Document edits/saving stay disabled for read-only projections while
  runtime actor controls remain interactive when the host enables it; saving
  snapshots/linked copies is always an explicit user action through existing
  Vault creation paths. Runtime state and source documents are never mutated by
  linked-view evaluation.

## Persistence

Vault reads/writes go through validated Electron IPC/preload contracts
(`readCanvas`, `saveCanvas`, `createCanvas`) with atomic writes,
`expectedSha256` optimistic concurrency, read-only SourceRef rejection, path
confinement, watcher self-write suppression, and explicit conflict/deleted
recovery actions in the workbench state slice. Agent-originated canvas changes
are applied through the watcher path, highlight changed nodes, and expose a
bounded undo stack in workbench state so users can revert each approved Agent
command from the Canvas toolbar/keyboard undo path.
