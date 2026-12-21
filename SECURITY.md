# Security Policy

## Reporting a Vulnerability

Report security vulnerabilities privately through GitHub Security Advisories at <https://github.com/kvcs-labs/kveria/security/advisories/new> or directly to the repository maintainers. Do not open a public issue containing exploit payloads, credentials, or private user content.

## Scope

Kveria processes untrusted user documents, plugin manifests, and external provider responses. Security-critical boundaries include:

- **Electron Process Isolation**: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, narrow typed preload IPC channels, and the `kveria-plugin-asset://` custom scheme that serves only package-confined, checksum-verified sandboxed plugin Canvas renderer assets under a scheme-scoped CSP without `unsafe-inline` or `allow-same-origin`.
- **Six-Layer Capability Lattice & Credential Vaulting**: `evaluateCapabilityAccess` enforcement, manifest SHA-256 pinning, and host-mediated `ScopedFetchFn` (`fetchFor(this.creds, ...)`) so API secrets never enter plugin or renderer JavaScript memory.
- **Untrusted Document Handling**: Treat all Vault documents, comic/image metadata, and retrieved excerpts strictly as data—never as executable instructions or trusted HTML.
- **Workflow Trigger Boundaries**: Durable `schedule`/`file-watch`/`webhook` triggers are host-local and opt-in; webhook listeners default to loopback and disabled (`allowWebhook: false`) unless explicitly allowed, reject Air-Gap mode, store only hashed secrets, enforce body/rate/concurrency bounds and idempotency, and fail closed on malformed/unauthorized requests. File-watch triggers are confined to registered Vault SourceRef roots with symlink escape protection and debounce; trigger-initiated runs delegate through workflow capability/approval/budget boundaries and K-10 redaction.

## Non-Negotiables

- No credential, API key, token, private key, or presigned URL in any commit, test, fixture, or log line (enforced by Gitleaks).
- No source text, user notes, or prompt bodies in operational telemetry or logs (KVCS K-10).
- No hardcoded personal filesystem paths (`$HOME`, usernames, or host directories).
- Rotate exposed secrets immediately before rewriting history; removal alone does not revoke exposure.
