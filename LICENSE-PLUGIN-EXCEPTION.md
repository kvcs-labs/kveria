# Kveria Plugin Interface Exception (GPL-3.0 Section 7 Additional Permission)

Copyright (c) 2026 KVCS Labs

This document states an **Additional Permission under Section 7 of the GNU General Public License, version 3 (`GPL-3.0-or-later`)**, applicable to the Kveria workbench (`kvcs-labs/kveria`, specifically `@kveria/desktop`, `@kveria/core`, and `@kveria/cli`).

## 1. Core Copyleft Baseline

All modifications to, and redistributions of, the Kveria core workbench (`@kveria/desktop`, `@kveria/core`, and `@kveria/cli`, or any program incorporating Kveria's GPL-licensed source code) remain strictly governed by the GNU General Public License, version 3 or (at your option) any later version ([`LICENSE`](LICENSE)).

`@kveria/plugin-sdk` (`packages/plugin-sdk/`) is separately licensed under the Apache License, Version 2.0 ([`packages/plugin-sdk/LICENSE`](packages/plugin-sdk/LICENSE)).

## 2. Additional Permission for Independent Plugins and External Services

As an additional permission under Section 7 of `GPL-3.0`, KVCS Labs grants permission to distribute, combine, link, load, or communicate with **Independent Extensions** under **any license of the author's choice**—including permissive open-source licenses or closed-source / proprietary licenses—without treating those Independent Extensions as derivative works of Kveria or subjecting them to the copyleft requirements of `GPL-3.0`, **provided all of the following conditions hold**:

1. **Public Boundary Compliance**: The Independent Extension interacts with Kveria exclusively through Kveria's documented public extension boundaries:
   - The `@kveria/plugin-sdk` contracts and Electron `utilityProcess` MessagePort / RPC host interface;
   - The documented WebAssembly / WASI plugin Host ABI;
   - Structured external process transports over `stdio` or local IPC, including **MCP** (Model Context Protocol), **ACP** (Agent Client Protocol), and documented JSON-RPC bridges; or
   - Networked client-server protocols (**MCP**, HTTP/HTTPS, SSE, JSON-RPC) communicating with remote or self-hosted backend services.
2. **No Core Source Incorporation**: The Independent Extension does not copy, statically incorporate, or create modified versions of Kveria's `GPL-3.0-or-later` source files outside `@kveria/plugin-sdk`.
3. **Separate Distribution Clarity**: When distributing an Independent Extension bundled with a copy of Kveria, the distributor complies with `GPL-3.0-or-later` obligations for the Kveria core workbench itself (including preserving notices and providing corresponding source code for Kveria).

## 3. Private / Internal Use Clarification

In accordance with `GPL-3.0`, running Kveria internally within an organization or privately on personal hardware—including loading or connecting internal-only plugins, WASM modules, native sidecars, or intranet model/knowledge backends without external redistribution—imposes no source-disclosure obligation for those private extensions or external services.

## 4. Compatibility Notice

In accordance with Section 7 of `GPL-3.0`, if any downstream party removes this Additional Permission from a copy of Kveria they convey, the unmodified `GPL-3.0-or-later` terms apply exclusively to that downstream copy; doing so does not retroactively affect permissions granted directly by KVCS Labs for upstream releases.
