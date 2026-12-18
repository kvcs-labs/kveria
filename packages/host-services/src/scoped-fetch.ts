import { randomUUID, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PluginCredentialHandle } from "@kveria/core";
import {
  assertUrlAllowedByNetworkAllow,
  PluginHostError,
} from "@kveria/plugin-host";
import {
  INTERNAL_RESOLVE_CREDENTIAL,
  type CredentialVault,
  type ResolvedCredentialInjection,
} from "./credential-vault.ts";

/** Supported log severity levels emitted by `K10SafeLogger`. */
export type K10LogLevel = "info" | "warn" | "error";

/** Structured K-10 compliant log record containing zero raw secrets or payloads. */
export interface K10SafeLogRecord {
  /** ISO-8601 timestamp. */
  readonly timestamp: string;
  /** Log severity level. */
  readonly level: K10LogLevel;
  /** Event identifier (for example `"scoped_fetch.completed"`). */
  readonly event: string;
  /** Optional request correlation identifier. */
  readonly correlationId?: string;
  /** Redacted non-sensitive metadata dictionary. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** K-10 compliant logger interface scrubbing credentials and payload text. */
export interface K10SafeLogger {
  /** Logs an informational event after K-10 sanitization. */
  info(event: string, metadata?: Readonly<Record<string, unknown>>): void;
  /** Logs a warning event after K-10 sanitization. */
  warn(event: string, metadata?: Readonly<Record<string, unknown>>): void;
  /** Logs an error event after K-10 sanitization. */
  error(event: string, metadata?: Readonly<Record<string, unknown>>): void;
}

/** Options accepted by `createK10SafeLogger`. */
export interface K10SafeLoggerOptions {
  /** Destination sink receiving sanitized `K10SafeLogRecord` entries. */
  readonly sink?: (record: K10SafeLogRecord) => void;
  /** Optional deterministic timestamp generator. */
  readonly nowIso?: () => string;
  /** Optional supplier returning known secret values to scrub from all logs. */
  readonly getKnownSecrets?: () => readonly string[];
}

/** Enterprise custom root CA and TLS verification policy. */
export interface EnterpriseTlsPolicy {
  /** Inline PEM certificate string or array of PEM certificate strings. */
  readonly caPem?: string | readonly string[];
  /** Filesystem path(s) to PEM-encoded custom CA certificate bundle(s). */
  readonly caBundlePaths?: readonly string[];
  /** Strict TLS certificate verification flag (defaults strictly to `true`). */
  readonly rejectUnauthorized?: boolean;
}

/** Validated enterprise TLS configuration ready for outbound transport. */
export interface ValidatedTlsConfig {
  /** Individual validated PEM `-----BEGIN CERTIFICATE-----` blocks. */
  readonly ca: readonly string[];
  /** Whether server certificate verification is strictly enforced. */
  readonly rejectUnauthorized: boolean;
}

/** Supported proxy URL protocol schemes. */
export type ProxyProtocol =
  | "http:"
  | "https:"
  | "socks:"
  | "socks4:"
  | "socks4a:"
  | "socks5:"
  | "socks5h:";

/** Enterprise HTTP/HTTPS/SOCKS proxy and `noProxy` bypass configuration. */
export interface EnterpriseProxyPolicy {
  /** HTTP proxy URL (for example `http://proxy.corp.local:8080`). */
  readonly httpProxy?: string;
  /** HTTPS proxy URL (for example `https://proxy.corp.local:8443`). */
  readonly httpsProxy?: string;
  /** SOCKS proxy URL (for example `socks5://127.0.0.1:1080`). */
  readonly socksProxy?: string;
  /** Hostname, `.suffix`, `*.wildcard`, IPv4, or IPv4 CIDR bypass rules. */
  readonly noProxy?: readonly string[];
}

/** Resolved proxy routing decision for a single target URL. */
export interface ResolvedProxyRoute {
  /** Raw proxy URL passed to the underlying transport, or `null` for direct. */
  readonly proxyUrl: string | null;
  /** Credential-redacted proxy URL safe for K-10 logging, or `null` for direct. */
  readonly redactedProxyUrl: string | null;
  /** Proxy scheme when routed through a proxy, or `null` for direct. */
  readonly protocol: ProxyProtocol | null;
  /** `true` when matched by a `noProxy` rule. */
  readonly bypassed: boolean;
}

/** Enterprise outbound network, air-gapped, TLS, and proxy policy. */
export interface EnterpriseNetworkPolicy {
  /** When `true`, blocks all non-loopback outbound requests before secret decryption. */
  readonly airGapped?: boolean;
  /** Controls whether explicitly allowlisted loopback hosts remain allowed in `airGapped` mode (defaults to `true`). */
  readonly allowLoopbackInAirGapped?: boolean;
  /** Permits plaintext `http:` to non-loopback hosts when `true` (defaults to `false`; loopback allows `http:` unless explicitly set to `false`). */
  readonly allowInsecureHttp?: boolean;
  /** Maximum HTTP redirects followed when `redirect` is `"follow"` (defaults to `5`). */
  readonly maxRedirects?: number;
  /** Enterprise TLS CA bundle and verification settings. */
  readonly tls?: EnterpriseTlsPolicy;
  /** Enterprise HTTP/HTTPS/SOCKS proxy and `noProxy` settings. */
  readonly proxy?: EnterpriseProxyPolicy;
}

/** Machine-readable error codes emitted by `ScopedFetchError`. */
export type ScopedFetchErrorCode =
  | "INVALID_TLS_CONFIG"
  | "INVALID_PROXY_CONFIG"
  | "PROXY_OR_TLS_FAILED"
  | "REDIRECT_LIMIT_EXCEEDED"
  | "CREDENTIAL_RESOLUTION_FAILED";

/** Structured error thrown for enterprise TLS, proxy, or redirect failures. */
export class ScopedFetchError extends Error {
  /** Machine-readable failure classification code. */
  readonly code: ScopedFetchErrorCode;

  /**
   * Constructs a `ScopedFetchError` instance.
   *
   * @param code Structured scoped-fetch error code.
   * @param message Redacted diagnostic message.
   * @param cause Optional underlying cause.
   */
  constructor(code: ScopedFetchErrorCode, message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "ScopedFetchError";
    this.code = code;
  }
}

/** Request parameters passed to `ScopedFetchTransport`. */
export interface ScopedFetchTransportInit {
  /** HTTP request method. */
  readonly method: string;
  /** Host-prepared headers including injected credential if same-origin. */
  readonly headers: Headers;
  /** Optional request body. */
  readonly body?: RequestInit["body"];
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal | null;
  /** Underlying transport must always use `"manual"` so redirects are host-validated. */
  readonly redirect: "manual";
  /** Validated enterprise TLS configuration. */
  readonly tls: ValidatedTlsConfig;
  /** Resolved proxy route for this hop. */
  readonly proxyRoute: ResolvedProxyRoute;
}

/** Pluggable low-level HTTP transport executed after host validation and header injection. */
export type ScopedFetchTransport = (
  url: string,
  init: ScopedFetchTransportInit,
) => Promise<Response>;

/** Optional async DNS resolver hook used for pre-secret DNS-rebinding SSRF checks. */
export type DnsLookupFn = (hostname: string) => Promise<readonly string[]>;

/** Classification of an outbound destination host for SSRF and Air-Gap policy. */
export type OutboundHostClassification =
  "loopback" | "link-local" | "private" | "public";

/** Configuration options accepted by `createHostScopedFetch`. */
export interface CreateHostScopedFetchOptions {
  /** Host-owned `CredentialVault` storing encrypted API secrets. */
  readonly vault: CredentialVault;
  /** Plugin or provider `networkAllow` allowlist rules. */
  readonly networkAllow: readonly string[];
  /** Optional enterprise air-gapped, TLS, and proxy policy. */
  readonly policy?: EnterpriseNetworkPolicy;
  /** Optional K-10 compliant logger receiving redacted metadata only. */
  readonly logger?: K10SafeLogger;
  /** Optional custom HTTP transport (defaults to Bun `fetch` with TLS/proxy options). */
  readonly transport?: ScopedFetchTransport;
  /** Optional DNS lookup callback for pre-secret DNS-rebinding SSRF validation. */
  readonly dnsLookup?: DnsLookupFn;
  /** Optional correlation ID factory for request logs. */
  readonly correlationIdFactory?: () => string;
}

/** Configuration options accepted by `createScopedStandardFetch`. */
export interface CreateScopedStandardFetchOptions {
  /** Provider or host `networkAllow` allowlist rules. */
  readonly networkAllow: readonly string[];
  /** Optional enterprise air-gapped, TLS, and proxy policy. */
  readonly policy?: EnterpriseNetworkPolicy;
  /** Optional K-10 compliant logger receiving redacted metadata only. */
  readonly logger?: K10SafeLogger;
  /** Optional custom HTTP transport (defaults to Bun `fetch` with TLS/proxy options). */
  readonly transport?: ScopedFetchTransport;
  /** Optional DNS lookup callback for pre-secret DNS-rebinding SSRF validation. */
  readonly dnsLookup?: DnsLookupFn;
  /** Optional correlation ID factory for request logs. */
  readonly correlationIdFactory?: () => string;
}

/**
 * Host-owned scoped fetch signature compatible with both `@kveria/core`'s
 * `HostScopedFetchFn` and `@kveria/plugin-sdk`'s `ScopedFetchFn`.
 */
export type HostScopedFetchFn = (
  creds: PluginCredentialHandle,
  url: string,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Policy-checked standard `fetch` signature for unauthenticated provider calls.
 * Enforces the same destination, `networkAllow`, Air-Gap, DNS-rebinding, and
 * redirect policy as `HostScopedFetchFn` without injecting credentials.
 */
export type ScopedStandardFetchFn = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

const REDACTED_MARKER = "[REDACTED]";
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([
  301, 302, 303, 307, 308,
]);
const IPV4_OCTET_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const PORT_RE = /^\d{1,5}$/;
const PEM_CERT_BLOCK_RE =
  /-----BEGIN CERTIFICATE-----([\r\n][A-Za-z0-9+/=\r\n]+)-----END CERTIFICATE-----/g;
const PEM_BEGIN_RE = /-----BEGIN CERTIFICATE-----/g;
const PEM_END_RE = /-----END CERTIFICATE-----/g;

const SENSITIVE_METADATA_KEYS: ReadonlySet<string> = new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "apikey",
  "api_key",
  "x-goog-api-key",
  "x-auth-token",
  "x-amz-security-token",
  "secret",
  "token",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "password",
  "passwd",
  "credential",
  "credentials",
  "cookie",
  "set-cookie",
  "privatekey",
  "private_key",
]);

const CONTENT_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
  "body",
  "payload",
  "content",
  "contents",
  "prompt",
  "prompts",
  "messages",
  "document",
  "documents",
  "text",
  "chunk",
  "chunks",
  "note",
  "notes",
  "rawbody",
  "requestbody",
  "responsebody",
]);

const SENSITIVE_QUERY_PARAMS: ReadonlySet<string> = new Set([
  "api_key",
  "apikey",
  "key",
  "token",
  "access_token",
  "secret",
  "password",
  "passwd",
  "auth",
  "sig",
  "signature",
  "x-amz-signature",
  "x-amz-security-token",
]);

const HTTP_PROXY_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const SOCKS_PROXY_PROTOCOLS: ReadonlySet<string> = new Set([
  "socks:",
  "socks4:",
  "socks4a:",
  "socks5:",
  "socks5h:",
]);

const URL_USERINFO_TERMINATOR_PATTERN = /[/\s"'<>]/;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function redactEmbeddedUrlUserinfo(text: string): string {
  let result = "";
  let cursor = 0;
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const separator = text.indexOf("://", searchFrom);
    if (separator < 0) {
      break;
    }
    let runStart = separator;
    while (runStart > cursor && isSchemeChar(text.charCodeAt(runStart - 1))) {
      runStart -= 1;
    }
    let schemeStart = runStart;
    while (
      schemeStart < separator &&
      !isAsciiLetter(text.charCodeAt(schemeStart))
    ) {
      schemeStart += 1;
    }
    if (schemeStart < separator) {
      const userStart = separator + 3;
      let userEnd = userStart;
      while (
        userEnd < text.length &&
        !URL_USERINFO_TERMINATOR_PATTERN.test(text[userEnd]!)
      ) {
        userEnd += 1;
      }
      const atIndex = text.lastIndexOf("@", userEnd - 1);
      if (atIndex > userStart) {
        result += text.slice(cursor, schemeStart);
        result += `${text.slice(schemeStart, userStart)}${REDACTED_MARKER}@`;
        cursor = atIndex + 1;
        searchFrom = cursor;
        continue;
      }
    }
    searchFrom = separator + 3;
  }
  if (cursor === 0) {
    return text;
  }
  return `${result}${text.slice(cursor)}`;
}

function expandSecretVariants(knownSecrets: readonly string[]): string[] {
  const variants = new Set<string>();
  for (const raw of knownSecrets) {
    if (typeof raw !== "string" || raw.length === 0) {
      continue;
    }
    variants.add(raw);
    if (raw.length >= 6) {
      const encoded = encodeURIComponent(raw);
      if (encoded !== raw) {
        variants.add(encoded);
      }
      variants.add(Buffer.from(raw, "utf8").toString("base64"));
    }
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

/**
 * Scrubs API keys, Bearer/Basic tokens, sensitive HTTP headers, URL/proxy
 * userinfo credentials, known vault secrets, and JSON payload bodies from log text.
 *
 * Complexity: Time `O(N * S)` in input length and known secret count, Space `O(N)`.
 *
 * @param input String, `Error`, or arbitrary value to format safely for logs.
 * @param knownSecrets Optional list of plaintext secret values to scrub explicitly.
 * @returns Redacted string safe under KVCS K-10 telemetry/logging rules.
 */
export function redactSecretsForLog(
  input: unknown,
  knownSecrets: readonly string[] = [],
): string {
  let text: string;
  if (typeof input === "string") {
    text = input;
  } else if (input instanceof Error) {
    text = `${input.name}: ${input.message}`;
  } else if (input === null || input === undefined) {
    return String(input);
  } else if (typeof input === "object") {
    try {
      text = JSON.stringify(
        redactUnknownValue(input, knownSecrets, new WeakSet()),
      );
    } catch {
      text = "[Unserializable Object]";
    }
  } else if (
    typeof input === "number" ||
    typeof input === "boolean" ||
    typeof input === "bigint" ||
    typeof input === "symbol"
  ) {
    text = String(input);
  } else {
    text = "[Unsupported Value]";
  }

  for (const variant of expandSecretVariants(knownSecrets)) {
    if (text.includes(variant)) {
      text = text.split(variant).join(REDACTED_MARKER);
    }
  }

  // Scrub URL/proxy embedded userinfo (`scheme://user:pass@host`)
  text = redactEmbeddedUrlUserinfo(text);

  // Scrub Authorization / Proxy-Authorization / x-api-key header-like fragments
  text = text.replace(
    /\b(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|x-auth-token|cookie|set-cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;'"|]+|[^\s,;'"|]+)/gi,
    (_match, keyName: string) => `${keyName}: ${REDACTED_MARKER}`,
  );

  // Scrub Bearer / Basic credentials
  text = text.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi,
    (_match, scheme: string) => `${scheme} ${REDACTED_MARKER}`,
  );

  // Scrub common provider API key prefixes
  text = text.replace(/\b(?:sk|pk|rk)-[A-Za-z0-9._-]{8,}\b/g, REDACTED_MARKER);
  text = text.replace(
    /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{10,}\b/g,
    REDACTED_MARKER,
  );
  text = text.replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, REDACTED_MARKER);
  text = text.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED_MARKER);
  text = text.replace(/\bAKIA[0-9A-Z]{16}\b/g, REDACTED_MARKER);

  // Scrub inline JSON payload/content fields in raw log strings
  text = text.replace(
    /"(body|payload|content|contents|prompt|prompts|messages|document|documents|text|rawBody|requestBody|responseBody)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|\[[^\]]*\]|\{[^}]*\})/gi,
    (_match, fieldName: string) => `"${fieldName}":"${REDACTED_MARKER}"`,
  );

  return text;
}

function redactHeadersRecord(
  rawHeaders: Record<string, unknown>,
  knownSecrets: readonly string[],
): Record<string, unknown> {
  const sanitized = Object.create(null) as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(rawHeaders)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    const lower = key.toLowerCase();
    if (SENSITIVE_METADATA_KEYS.has(lower)) {
      sanitized[key] = REDACTED_MARKER;
    } else {
      sanitized[key] = redactSecretsForLog(rawHeaders[key], knownSecrets);
    }
  }
  return sanitized;
}

function redactUnknownValue(
  value: unknown,
  knownSecrets: readonly string[],
  seen: WeakSet<object>,
  keyHint?: string,
): unknown {
  if (keyHint !== undefined) {
    const lowerKey = keyHint.toLowerCase();
    if (
      SENSITIVE_METADATA_KEYS.has(lowerKey) ||
      CONTENT_PAYLOAD_KEYS.has(lowerKey)
    ) {
      return REDACTED_MARKER;
    }
  }

  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return value;
  }
  if (typeof value === "string") {
    return redactSecretsForLog(value, knownSecrets);
  }
  if (value instanceof Error) {
    return redactSecretsForLog(value, knownSecrets);
  }
  if (
    value === undefined ||
    typeof value === "bigint" ||
    typeof value === "symbol"
  ) {
    return redactSecretsForLog(String(value), knownSecrets);
  }
  if (typeof value !== "object") {
    return "[Unsupported Value]";
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactUnknownValue(item, knownSecrets, seen));
    }

    if (
      keyHint !== undefined &&
      keyHint.toLowerCase() === "headers" &&
      !(value instanceof Headers)
    ) {
      return redactHeadersRecord(
        value as Record<string, unknown>,
        knownSecrets,
      );
    }

    if (value instanceof Headers) {
      const record: Record<string, unknown> = {};
      for (const [hKey, hVal] of value.entries()) {
        record[hKey] = hVal;
      }
      return redactHeadersRecord(record, knownSecrets);
    }

    const out: Record<string, unknown> = {};
    for (const prop of Object.getOwnPropertyNames(value)) {
      if (
        prop === "__proto__" ||
        prop === "constructor" ||
        prop === "prototype"
      ) {
        continue;
      }
      out[prop] = redactUnknownValue(
        (value as Record<string, unknown>)[prop],
        knownSecrets,
        seen,
        prop,
      );
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Recursively sanitizes structured log metadata under KVCS K-10 boundaries,
 * replacing credentials, headers, and document/prompt payload fields with
 * `"[REDACTED]"`.
 *
 * @param metadata Raw metadata dictionary.
 * @param knownSecrets Optional list of plaintext secret values to scrub.
 * @returns Sanitized plain metadata object.
 */
export function redactMetadataForLog(
  metadata: Readonly<Record<string, unknown>>,
  knownSecrets: readonly string[] = [],
): Record<string, unknown> {
  const result = redactUnknownValue(
    metadata,
    knownSecrets,
    new WeakSet<object>(),
  );
  return typeof result === "object" && result !== null && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : {};
}

/**
 * Redacts embedded URL userinfo and sensitive query parameters while leaving
 * origin and pathname readable for diagnostics.
 *
 * @param rawUrl Candidate URL string.
 * @returns Sanitized URL string safe for logs.
 */
export function redactUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const hadUserinfo = parsed.username !== "" || parsed.password !== "";
    if (hadUserinfo) {
      parsed.username = "";
      parsed.password = "";
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, REDACTED_MARKER);
      }
    }
    const serialized = parsed.toString();
    if (!hadUserinfo) {
      return serialized;
    }
    const schemeSep = `${parsed.protocol}//`;
    return serialized.startsWith(schemeSep)
      ? `${schemeSep}${REDACTED_MARKER}@${serialized.slice(schemeSep.length)}`
      : serialized;
  } catch {
    return redactSecretsForLog(rawUrl);
  }
}

/**
 * Creates a K-10 compliant structured logger that scrubs API keys, auth
 * headers, proxy credentials, known vault secrets, and payload contents before
 * forwarding entries to `sink`.
 *
 * @param options Sink callback, clock override, and optional secret supplier.
 * @returns K-10 compliant `K10SafeLogger`.
 */
export function createK10SafeLogger(
  options: K10SafeLoggerOptions = {},
): K10SafeLogger {
  const sink = options.sink;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const getKnownSecrets = options.getKnownSecrets ?? (() => []);

  const emit = (
    level: K10LogLevel,
    event: string,
    metadata: Readonly<Record<string, unknown>> = {},
  ): void => {
    if (sink === undefined) {
      return;
    }
    const knownSecrets = getKnownSecrets();
    const sanitizedMetadata = redactMetadataForLog(metadata, knownSecrets);
    const correlationId =
      typeof sanitizedMetadata.correlationId === "string"
        ? sanitizedMetadata.correlationId
        : undefined;
    if (correlationId !== undefined) {
      delete sanitizedMetadata.correlationId;
    }

    sink({
      timestamp: nowIso(),
      level,
      event: redactSecretsForLog(event, knownSecrets),
      ...(correlationId !== undefined ? { correlationId } : {}),
      metadata: sanitizedMetadata,
    });
  };

  return {
    info: (event, metadata) => emit("info", event, metadata),
    warn: (event, metadata) => emit("warn", event, metadata),
    error: (event, metadata) => emit("error", event, metadata),
  };
}

function extractValidatedPemCerts(
  rawPem: string,
  sourceLabel: string,
): string[] {
  const trimmed = rawPem.trim();
  if (trimmed.length === 0) {
    throw new ScopedFetchError(
      "INVALID_TLS_CONFIG",
      `Custom CA PEM input (${sourceLabel}) is empty.`,
    );
  }

  const beginCount = (trimmed.match(PEM_BEGIN_RE) ?? []).length;
  const endCount = (trimmed.match(PEM_END_RE) ?? []).length;
  if (beginCount === 0 || beginCount !== endCount) {
    throw new ScopedFetchError(
      "INVALID_TLS_CONFIG",
      `Custom CA PEM input (${sourceLabel}) contains missing or unbalanced CERTIFICATE markers.`,
    );
  }

  const certs: string[] = [];
  PEM_CERT_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null = PEM_CERT_BLOCK_RE.exec(trimmed);
  while (match !== null) {
    const block = match[0];
    const base64Body = (match[1] ?? "").replace(/\s+/g, "");
    if (
      base64Body.length === 0 ||
      !/^[A-Za-z0-9+/]+=*$/.test(base64Body) ||
      base64Body.length % 4 !== 0
    ) {
      throw new ScopedFetchError(
        "INVALID_TLS_CONFIG",
        `Custom CA PEM block (${sourceLabel}) contains invalid Base64 certificate data.`,
      );
    }

    try {
      // Validate genuine ASN.1 DER X.509 certificate structure.
      new X509Certificate(block);
    } catch (error: unknown) {
      throw new ScopedFetchError(
        "INVALID_TLS_CONFIG",
        `Custom CA PEM block (${sourceLabel}) is not a valid X.509 certificate.`,
        error,
      );
    }

    certs.push(block);
    match = PEM_CERT_BLOCK_RE.exec(trimmed);
  }

  if (certs.length !== beginCount) {
    throw new ScopedFetchError(
      "INVALID_TLS_CONFIG",
      `Custom CA PEM input (${sourceLabel}) contains malformed certificate blocks.`,
    );
  }

  return certs;
}

/**
 * Validates and loads custom enterprise PEM root CA bundles and enforces
 * fail-closed TLS verification defaults (`rejectUnauthorized: true`).
 *
 * Complexity: Time `O(C)` in total certificate bytes, Space `O(C)`.
 *
 * @param tls Optional enterprise TLS configuration.
 * @returns Validated certificate array and `rejectUnauthorized` boolean.
 * @throws {ScopedFetchError} With `INVALID_TLS_CONFIG` on unreadable files or malformed PEM certificates.
 */
export function validateAndLoadCaPemBundle(
  tls?: EnterpriseTlsPolicy,
): ValidatedTlsConfig {
  const rejectUnauthorized = tls?.rejectUnauthorized ?? true;
  if (typeof rejectUnauthorized !== "boolean") {
    throw new ScopedFetchError(
      "INVALID_TLS_CONFIG",
      "tls.rejectUnauthorized must be a boolean.",
    );
  }
  if (!rejectUnauthorized) {
    throw new ScopedFetchError(
      "INVALID_TLS_CONFIG",
      "tls.rejectUnauthorized cannot be disabled; configure caPem or caBundlePaths for enterprise CAs instead.",
    );
  }

  const certs: string[] = [];

  if (tls?.caPem !== undefined) {
    const pemInputs: readonly unknown[] = Array.isArray(tls.caPem)
      ? (tls.caPem as readonly unknown[])
      : [tls.caPem];
    for (let i = 0; i < pemInputs.length; i += 1) {
      const pemText = pemInputs[i];
      if (typeof pemText !== "string") {
        throw new ScopedFetchError(
          "INVALID_TLS_CONFIG",
          `tls.caPem[${i}] must be a PEM string.`,
        );
      }
      certs.push(...extractValidatedPemCerts(pemText, `caPem[${i}]`));
    }
  }

  if (tls?.caBundlePaths !== undefined) {
    for (const rawPath of tls.caBundlePaths) {
      const cleanPath = rawPath.trim();
      if (cleanPath.length === 0 || cleanPath.includes("\0")) {
        throw new ScopedFetchError(
          "INVALID_TLS_CONFIG",
          "tls.caBundlePaths entries must be non-empty paths without NUL bytes.",
        );
      }
      let fileContents: string;
      try {
        fileContents = readFileSync(cleanPath, "utf8");
      } catch (error: unknown) {
        throw new ScopedFetchError(
          "INVALID_TLS_CONFIG",
          `Unable to read custom CA bundle at "${cleanPath}".`,
          error,
        );
      }
      certs.push(
        ...extractValidatedPemCerts(fileContents, `file:${cleanPath}`),
      );
    }
  }

  return {
    ca: certs,
    rejectUnauthorized,
  };
}

function parseIpv4ToUint32(rawHost: string): number | null {
  const parts = rawHost.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let acc = 0;
  for (const part of parts) {
    if (!IPV4_OCTET_RE.test(part)) {
      return null;
    }
    acc = ((acc << 8) | Number.parseInt(part, 10)) >>> 0;
  }
  return acc;
}

function validateProxyUrl(
  rawProxy: string,
  field: string,
  allowedProtocols: ReadonlySet<string>,
): URL {
  const trimmed = rawProxy.trim();
  if (trimmed.length === 0) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      `${field} must be a non-empty URL when provided.`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error: unknown) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      `${field} is not a valid URL: ${redactSecretsForLog(trimmed)}`,
      error,
    );
  }
  if (!allowedProtocols.has(parsed.protocol)) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      `${field} uses unsupported proxy protocol "${parsed.protocol}".`,
    );
  }
  if (parsed.hostname.length === 0) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      `${field} must include a proxy hostname.`,
    );
  }
  return parsed;
}

function validateProxyPolicy(proxyPolicy?: EnterpriseProxyPolicy): void {
  if (proxyPolicy === undefined) {
    return;
  }
  if (proxyPolicy.httpProxy !== undefined) {
    validateProxyUrl(proxyPolicy.httpProxy, "httpProxy", HTTP_PROXY_PROTOCOLS);
  }
  if (proxyPolicy.httpsProxy !== undefined) {
    validateProxyUrl(
      proxyPolicy.httpsProxy,
      "httpsProxy",
      HTTP_PROXY_PROTOCOLS,
    );
  }
  if (proxyPolicy.socksProxy !== undefined) {
    validateProxyUrl(
      proxyPolicy.socksProxy,
      "socksProxy",
      SOCKS_PROXY_PROTOCOLS,
    );
  }
  if (proxyPolicy.noProxy !== undefined) {
    for (const rule of proxyPolicy.noProxy) {
      if (typeof rule !== "string" || rule.trim().length === 0) {
        throw new ScopedFetchError(
          "INVALID_PROXY_CONFIG",
          "proxy.noProxy rules must be non-empty strings.",
        );
      }
    }
  }
}

function matchesNoProxyRule(
  hostname: string,
  effectivePort: number,
  targetIpv4: number | null,
  rawRule: string,
): boolean {
  const trimmed = rawRule.trim().toLowerCase();
  if (trimmed === "*") {
    return true;
  }

  let hostPart = trimmed;
  let rulePort: number | undefined;
  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx !== -1 && trimmed.indexOf(":") === colonIdx) {
    const maybePort = trimmed.slice(colonIdx + 1);
    if (!PORT_RE.test(maybePort)) {
      return false;
    }
    rulePort = Number.parseInt(maybePort, 10);
    hostPart = trimmed.slice(0, colonIdx);
  }

  if (rulePort !== undefined && rulePort !== effectivePort) {
    return false;
  }

  if (hostPart.includes("/")) {
    const [ipStr, prefixStr] = hostPart.split("/");
    const ipInt = ipStr !== undefined ? parseIpv4ToUint32(ipStr) : null;
    if (
      ipInt === null ||
      prefixStr === undefined ||
      !/^\d{1,2}$/.test(prefixStr)
    ) {
      return false;
    }
    const prefix = Number.parseInt(prefixStr, 10);
    if (prefix < 0 || prefix > 32) {
      return false;
    }
    const mask =
      prefix === 0
        ? 0
        : prefix === 32
          ? 0xffff_ffff
          : (0xffff_ffff << (32 - prefix)) >>> 0;
    return (
      targetIpv4 !== null && (targetIpv4 & mask) >>> 0 === (ipInt & mask) >>> 0
    );
  }

  const ruleIpv4 = parseIpv4ToUint32(hostPart);
  if (ruleIpv4 !== null) {
    return targetIpv4 !== null && targetIpv4 === ruleIpv4;
  }

  if (hostPart.startsWith("*.")) {
    const suffix = hostPart.slice(2);
    return (
      suffix.length > 0 &&
      hostname.length > suffix.length + 1 &&
      hostname.endsWith(`.${suffix}`)
    );
  }

  const cleanDomain = hostPart.startsWith(".") ? hostPart.slice(1) : hostPart;
  if (cleanDomain.length === 0) {
    return false;
  }
  return hostname === cleanDomain || hostname.endsWith(`.${cleanDomain}`);
}

/**
 * Resolves the enterprise proxy route (`httpProxy`, `httpsProxy`, `socksProxy`,
 * and `noProxy` bypass rules) for a parsed target `URL`.
 *
 * Complexity: Time `O(P)` in `noProxy.length`, Space `O(1)`.
 *
 * @param targetUrl Parsed target request URL.
 * @param proxyPolicy Optional enterprise proxy configuration.
 * @returns Resolved proxy route with credential-redacted logging metadata.
 * @throws {ScopedFetchError} With `INVALID_PROXY_CONFIG` if proxy URLs are malformed.
 */
export function resolveProxyForUrl(
  targetUrl: URL,
  proxyPolicy?: EnterpriseProxyPolicy,
): ResolvedProxyRoute {
  validateProxyPolicy(proxyPolicy);

  if (proxyPolicy === undefined) {
    return {
      proxyUrl: null,
      redactedProxyUrl: null,
      protocol: null,
      bypassed: false,
    };
  }

  const hostname = normalizeHostname(targetUrl.hostname);
  const effectivePort =
    targetUrl.port !== ""
      ? Number.parseInt(targetUrl.port, 10)
      : targetUrl.protocol === "https:"
        ? 443
        : 80;
  const targetIpv4 = parseIpv4ToUint32(hostname);

  for (const rule of proxyPolicy.noProxy ?? []) {
    if (matchesNoProxyRule(hostname, effectivePort, targetIpv4, rule)) {
      return {
        proxyUrl: null,
        redactedProxyUrl: null,
        protocol: null,
        bypassed: true,
      };
    }
  }

  let selectedRaw: string | undefined;
  let allowedSet: ReadonlySet<string> = HTTP_PROXY_PROTOCOLS;
  if (targetUrl.protocol === "https:") {
    if (proxyPolicy.httpsProxy !== undefined) {
      selectedRaw = proxyPolicy.httpsProxy;
      allowedSet = HTTP_PROXY_PROTOCOLS;
    } else if (proxyPolicy.httpProxy !== undefined) {
      selectedRaw = proxyPolicy.httpProxy;
      allowedSet = HTTP_PROXY_PROTOCOLS;
    } else if (proxyPolicy.socksProxy !== undefined) {
      selectedRaw = proxyPolicy.socksProxy;
      allowedSet = SOCKS_PROXY_PROTOCOLS;
    }
  } else {
    if (proxyPolicy.httpProxy !== undefined) {
      selectedRaw = proxyPolicy.httpProxy;
      allowedSet = HTTP_PROXY_PROTOCOLS;
    } else if (proxyPolicy.socksProxy !== undefined) {
      selectedRaw = proxyPolicy.socksProxy;
      allowedSet = SOCKS_PROXY_PROTOCOLS;
    }
  }

  if (selectedRaw === undefined) {
    return {
      proxyUrl: null,
      redactedProxyUrl: null,
      protocol: null,
      bypassed: false,
    };
  }

  const parsedProxy = validateProxyUrl(selectedRaw, "proxy", allowedSet);
  return {
    proxyUrl: parsedProxy.toString(),
    redactedProxyUrl: redactUrlForLog(parsedProxy.toString()),
    protocol: parsedProxy.protocol as ProxyProtocol,
    bypassed: false,
  };
}

function normalizeHostname(rawHostname: string): string {
  const lower = rawHostname.trim().toLowerCase();
  const unbracketed =
    lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;
  const zoneIdx = unbracketed.indexOf("%");
  return zoneIdx >= 0 ? unbracketed.slice(0, zoneIdx) : unbracketed;
}

const IPV6_GROUP_RE = /^[0-9a-f]{1,4}$/;

/**
 * Parses an IPv6 literal (compressed `::`, full 8-hextet, or embedded trailing
 * dotted-quad IPv4) into 8 canonical 16-bit unsigned integers.
 *
 * Complexity: Time `O(L)` in address string length, Space `O(1)`.
 */
function parseIpv6ToHextets(rawIp: string): readonly number[] | null {
  const clean = normalizeHostname(rawIp);
  if (clean.length === 0 || !clean.includes(":")) {
    return null;
  }

  const doubleColonParts = clean.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegment = (
    segment: string,
    allowTrailingIpv4: boolean,
  ): number[] | null => {
    if (segment === "") {
      return [];
    }
    const tokens = segment.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.includes(".")) {
        if (!allowTrailingIpv4 || i !== tokens.length - 1) {
          return null;
        }
        const ipv4 = parseIpv4ToUint32(token);
        if (ipv4 === null) {
          return null;
        }
        groups.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
        continue;
      }
      if (!IPV6_GROUP_RE.test(token)) {
        return null;
      }
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(clean, true);
    return groups !== null && groups.length === 8 ? groups : null;
  }

  const head = parseSegment(doubleColonParts[0] ?? "", false);
  const tail = parseSegment(doubleColonParts[1] ?? "", true);
  if (head === null || tail === null) {
    return null;
  }
  const zeroCount = 8 - head.length - tail.length;
  if (zeroCount < 1) {
    return null;
  }
  return [...head, ...new Array<number>(zeroCount).fill(0), ...tail];
}

function extractEmbeddedIpv4FromIpv6(
  hextets: readonly number[],
): number | null {
  const upperFiveZero =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0;
  if (!upperFiveZero) {
    return null;
  }
  const h5 = hextets[5] ?? 0;
  const h6 = hextets[6] ?? 0;
  const h7 = hextets[7] ?? 0;
  // IPv4-mapped IPv6 (`::ffff:0:0/96`)
  if (h5 === 0xffff) {
    return ((h6 << 16) | h7) >>> 0;
  }
  // Deprecated IPv4-compatible IPv6 (`::/96`), excluding `::` and `::1`
  if (h5 === 0 && (h6 !== 0 || h7 > 1)) {
    return ((h6 << 16) | h7) >>> 0;
  }
  return null;
}

function resolveHostIpv4Uint32(cleanHost: string): number | null {
  const direct = parseIpv4ToUint32(cleanHost);
  if (direct !== null) {
    return direct;
  }
  const hextets = parseIpv6ToHextets(cleanHost);
  return hextets !== null ? extractEmbeddedIpv4FromIpv6(hextets) : null;
}

function isIpv6Loopback(hextets: readonly number[]): boolean {
  return (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 1
  );
}

function isIpv6Unspecified(hextets: readonly number[]): boolean {
  return hextets.every((group) => group === 0);
}

function isLoopbackIpOrHost(hostname: string): boolean {
  const clean = normalizeHostname(hostname);
  if (clean === "localhost" || clean.endsWith(".localhost")) {
    return true;
  }
  const hextets = parseIpv6ToHextets(clean);
  if (hextets !== null && isIpv6Loopback(hextets)) {
    return true;
  }
  const ipv4 =
    parseIpv4ToUint32(clean) ??
    (hextets !== null ? extractEmbeddedIpv4FromIpv6(hextets) : null);
  return ipv4 !== null && ((ipv4 >>> 24) & 0xff) === 127;
}

function isHardSsrfMetadataOrUnspecifiedIp(ipOrHost: string): boolean {
  const clean = normalizeHostname(ipOrHost);
  const hextets = parseIpv6ToHextets(clean);
  if (hextets !== null) {
    if (isIpv6Unspecified(hextets)) {
      return true;
    }
    const firstHextet = hextets[0] ?? 0;
    // IPv6 link-local unicast (`fe80::/10`)
    if ((firstHextet & 0xffc0) === 0xfe80) {
      return true;
    }
  }
  const ipv4 =
    parseIpv4ToUint32(clean) ??
    (hextets !== null ? extractEmbeddedIpv4FromIpv6(hextets) : null);
  if (ipv4 === null) {
    return false;
  }
  const firstOctet = (ipv4 >>> 24) & 0xff;
  const secondOctet = (ipv4 >>> 16) & 0xff;
  // 0.0.0.0/8 (unspecified) or 169.254.0.0/16 (link-local / cloud metadata)
  return firstOctet === 0 || (firstOctet === 169 && secondOctet === 254);
}

function isPrivateOrRestrictedResolvedIp(ip: string): boolean {
  const clean = normalizeHostname(ip);
  if (isLoopbackIpOrHost(clean) || isHardSsrfMetadataOrUnspecifiedIp(clean)) {
    return true;
  }
  const hextets = parseIpv6ToHextets(clean);
  if (hextets !== null) {
    const firstHextet = hextets[0] ?? 0;
    // IPv6 Unique Local Addresses (`fc00::/7`) or Multicast (`ff00::/8`)
    if (
      (firstHextet & 0xfe00) === 0xfc00 ||
      (firstHextet & 0xff00) === 0xff00
    ) {
      return true;
    }
  }
  const ipv4 = resolveHostIpv4Uint32(clean);
  if (ipv4 === null) {
    return false;
  }
  const a = (ipv4 >>> 24) & 0xff;
  const b = (ipv4 >>> 16) & 0xff;
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

/**
 * Classifies an outbound hostname or IP literal into loopback, link-local
 * (including cloud metadata and unspecified addresses), private/intranet, or
 * public destination categories for SSRF and Air-Gap policy enforcement.
 *
 * Complexity: Time `O(L)` in host length, Space `O(1)`.
 *
 * @param rawHostname Hostname or IP literal extracted from a URL.
 * @returns Normalized destination host classification.
 */
export function classifyOutboundHostname(
  rawHostname: string,
): OutboundHostClassification {
  const hostname = normalizeHostname(rawHostname);
  if (isLoopbackIpOrHost(hostname)) {
    return "loopback";
  }
  if (isHardSsrfMetadataOrUnspecifiedIp(hostname)) {
    return "link-local";
  }
  if (isPrivateOrRestrictedResolvedIp(hostname)) {
    return "private";
  }
  return "public";
}

async function validateOutboundDestination(
  rawUrl: string,
  networkAllow: readonly string[],
  policy: EnterpriseNetworkPolicy,
  dnsLookup?: DnsLookupFn,
): Promise<{
  readonly parsedUrl: URL;
  readonly proxyRoute: ResolvedProxyRoute;
}> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      `Malformed outbound URL rejected: ${redactSecretsForLog(rawUrl)}`,
    );
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      `Unsupported URL scheme "${parsedUrl.protocol}" rejected.`,
    );
  }

  if (parsedUrl.username !== "" || parsedUrl.password !== "") {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      "URLs with embedded userinfo credentials are forbidden.",
    );
  }

  const hostname = normalizeHostname(parsedUrl.hostname);
  const isLoopback = isLoopbackIpOrHost(hostname);

  if (policy.airGapped === true) {
    if (!isLoopback) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Air-gapped policy blocked non-loopback destination "${hostname}".`,
      );
    }
    if (policy.allowLoopbackInAirGapped === false) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Air-gapped policy blocked loopback destination "${hostname}".`,
      );
    }
  }

  if (parsedUrl.protocol === "http:") {
    if (!isLoopback && policy.allowInsecureHttp !== true) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Plaintext HTTP destination "${hostname}" rejected; HTTPS is required.`,
      );
    }
    if (isLoopback && policy.allowInsecureHttp === false) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Plaintext HTTP destination "${hostname}" rejected because allowInsecureHttp is false.`,
      );
    }
  }

  if (isHardSsrfMetadataOrUnspecifiedIp(hostname)) {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      `Restricted link-local/metadata destination "${hostname}" rejected.`,
    );
  }

  const allowedUrl = assertUrlAllowedByNetworkAllow(
    parsedUrl.toString(),
    networkAllow,
  );

  // Prevent DNS-rebinding SSRF when a DNS hostname resolves to loopback/private/metadata IPs.
  const isLiteralIp =
    parseIpv4ToUint32(hostname) !== null ||
    parseIpv6ToHextets(hostname) !== null;
  if (dnsLookup !== undefined && !isLiteralIp && hostname !== "localhost") {
    let resolvedIps: readonly string[];
    try {
      resolvedIps = await dnsLookup(hostname);
    } catch {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `DNS resolution failed for "${hostname}".`,
      );
    }
    if (resolvedIps.length === 0) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `DNS resolution returned no addresses for "${hostname}".`,
      );
    }
    for (const ip of resolvedIps) {
      if (isPrivateOrRestrictedResolvedIp(ip)) {
        throw new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `DNS rebinding SSRF blocked: "${hostname}" resolved to restricted address.`,
        );
      }
    }
  }

  const proxyRoute = resolveProxyForUrl(allowedUrl, policy.proxy);
  return { parsedUrl: allowedUrl, proxyRoute };
}

function defaultBunFetchTransport(
  url: string,
  init: ScopedFetchTransportInit,
): Promise<Response> {
  const bunInit: BunFetchRequestInit = {
    method: init.method,
    headers: init.headers,
    body: init.body,
    signal: init.signal ?? undefined,
    redirect: "manual",
    tls: {
      rejectUnauthorized: init.tls.rejectUnauthorized,
      ...(init.tls.ca.length > 0 ? { ca: [...init.tls.ca] } : {}),
    },
    proxy:
      init.proxyRoute.proxyUrl !== null
        ? { url: init.proxyRoute.proxyUrl, respectNoProxy: false }
        : false,
  };
  return fetch(url, bunInit);
}

function stripSensitiveHeadersForHost(
  source: HeadersInit | undefined,
  injectedHeaderName: string,
): Headers {
  const out = new Headers(source);
  out.delete("authorization");
  out.delete("proxy-authorization");
  out.delete(injectedHeaderName.toLowerCase());
  return out;
}

function stripHeadersOnCrossOrigin(
  headers: Headers,
  injectedHeaderName?: string,
): Headers {
  const out = new Headers(headers);
  out.delete("authorization");
  out.delete("proxy-authorization");
  out.delete("x-api-key");
  out.delete("cookie");
  if (injectedHeaderName !== undefined) {
    out.delete(injectedHeaderName.toLowerCase());
  }
  return out;
}

function stripHeadersCrossOrigin(
  headers: Headers,
  injectedHeaderName: string,
): Headers {
  return stripHeadersOnCrossOrigin(headers, injectedHeaderName);
}

/**
 * Builds a host-owned `HostScopedFetchFn` compatible with `@kveria/core`'s
 * `RemoteRuntime` and `@kveria/plugin-sdk`'s `ScopedFetchFn`.
 *
 * Security invariants enforced on every call:
 * 1. Validates `airGapped`, HTTPS/scheme policy, SSRF/DNS-rebinding,
 *    `networkAllow`, TLS CA bundle, and proxy routing **BEFORE** ever decrypting
 *    the credential handle from `CredentialVault`.
 * 2. Injects credentials exclusively into outbound host memory headers.
 * 3. Forces manual redirect inspection: re-validates every redirect `Location`
 *    against SSRF/allowlist rules and strips credentials on cross-origin hops.
 * 4. Logs only K-10 redacted metadata (never plaintext keys, headers, or bodies).
 *
 * @param options Vault, `networkAllow`, enterprise policy, logger, and transport options.
 * @returns Host-mediated `HostScopedFetchFn`.
 * @throws {ScopedFetchError} At creation if TLS CA bundle or proxy policy is invalid.
 */
export function createHostScopedFetch(
  options: CreateHostScopedFetchOptions,
): HostScopedFetchFn {
  const policy: EnterpriseNetworkPolicy = options.policy ?? {};
  const validatedTls = validateAndLoadCaPemBundle(policy.tls);
  validateProxyPolicy(policy.proxy);

  const maxRedirects = policy.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  if (
    !Number.isInteger(maxRedirects) ||
    maxRedirects < 0 ||
    maxRedirects > 20
  ) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      "policy.maxRedirects must be an integer between 0 and 20.",
    );
  }

  const transport = options.transport ?? defaultBunFetchTransport;
  const logger = options.logger ?? createK10SafeLogger();
  const correlationIdFactory =
    options.correlationIdFactory ?? (() => randomUUID());

  return async (
    creds: PluginCredentialHandle,
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const startedAt = Date.now();
    const correlationId = correlationIdFactory();
    const method = (init?.method ?? "GET").toUpperCase();

    if (
      creds === null ||
      typeof creds !== "object" ||
      typeof creds.keyRef !== "string" ||
      creds.keyRef.trim().length === 0 ||
      typeof creds.profileId !== "string" ||
      creds.profileId.trim().length === 0
    ) {
      throw new ScopedFetchError(
        "CREDENTIAL_RESOLUTION_FAILED",
        "PluginCredentialHandle must provide non-empty keyRef and profileId.",
      );
    }

    if (init?.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }

    // 1. Pre-secret validation: MUST reject disallowed/SSRF URLs BEFORE touching vault!
    let initialRoute: {
      readonly parsedUrl: URL;
      readonly proxyRoute: ResolvedProxyRoute;
    };
    try {
      initialRoute = await validateOutboundDestination(
        url,
        options.networkAllow,
        policy,
        options.dnsLookup,
      );
    } catch (error: unknown) {
      logger.warn("scoped_fetch.denied", {
        correlationId,
        method,
        url: redactUrlForLog(url),
        keyRef: creds.keyRef,
        profileId: creds.profileId,
        reason: redactSecretsForLog(error),
      });
      throw error;
    }

    // 2. Decrypt secret ONLY after destination & policy verification passed.
    let resolved: ResolvedCredentialInjection;
    try {
      resolved = options.vault[INTERNAL_RESOLVE_CREDENTIAL](creds);
    } catch (error: unknown) {
      logger.error("scoped_fetch.credential_failed", {
        correlationId,
        method,
        url: redactUrlForLog(initialRoute.parsedUrl.toString()),
        keyRef: creds.keyRef,
        profileId: creds.profileId,
        reason: redactSecretsForLog(error),
      });
      throw error;
    }

    const knownSecrets = [resolved.secretValue];
    const redirectMode = init?.redirect ?? "follow";
    const initialOrigin = initialRoute.parsedUrl.origin;

    let currentUrl = initialRoute.parsedUrl;
    let currentProxy = initialRoute.proxyRoute;
    let currentMethod = method;
    let currentBody: RequestInit["body"] | undefined = init?.body;
    let currentHeaders = stripSensitiveHeadersForHost(
      init?.headers,
      resolved.headerName,
    );
    currentHeaders.set(resolved.headerName, resolved.headerValue);

    let redirectCount = 0;

    try {
      while (true) {
        const response = await transport(currentUrl.toString(), {
          method: currentMethod,
          headers: currentHeaders,
          body: currentBody,
          signal: init?.signal,
          redirect: "manual",
          tls: validatedTls,
          proxyRoute: currentProxy,
        });

        const isRedirect = REDIRECT_STATUSES.has(response.status);
        const locationHeader = response.headers.get("location");

        if (!isRedirect || locationHeader === null) {
          logger.info("scoped_fetch.completed", {
            correlationId,
            method: currentMethod,
            url: redactSecretsForLog(
              redactUrlForLog(currentUrl.toString()),
              knownSecrets,
            ),
            keyRef: resolved.keyRef,
            profileId: resolved.profileId,
            proxyUsed: currentProxy.redactedProxyUrl ?? "direct",
            proxyBypassed: currentProxy.bypassed,
            status: response.status,
            redirectCount,
            durationMs: Date.now() - startedAt,
          });
          return response;
        }

        if (redirectMode === "manual") {
          logger.info("scoped_fetch.redirect_manual", {
            correlationId,
            method: currentMethod,
            url: redactSecretsForLog(
              redactUrlForLog(currentUrl.toString()),
              knownSecrets,
            ),
            keyRef: resolved.keyRef,
            profileId: resolved.profileId,
            status: response.status,
            durationMs: Date.now() - startedAt,
          });
          return response;
        }

        if (redirectMode === "error") {
          await response.body?.cancel();
          throw new PluginHostError(
            "NETWORK_NOT_ALLOWED",
            `Redirect blocked by redirect="error" policy from ${redactSecretsForLog(redactUrlForLog(currentUrl.toString()), knownSecrets)}.`,
          );
        }

        if (redirectCount >= maxRedirects) {
          await response.body?.cancel();
          throw new ScopedFetchError(
            "REDIRECT_LIMIT_EXCEEDED",
            `Exceeded maximum redirect limit (${maxRedirects}).`,
          );
        }

        let resolvedTargetUrl: string;
        try {
          resolvedTargetUrl = new URL(locationHeader, currentUrl).toString();
        } catch {
          await response.body?.cancel();
          throw new PluginHostError(
            "NETWORK_NOT_ALLOWED",
            "Malformed redirect Location header rejected.",
          );
        }

        await response.body?.cancel();

        const nextHop = await validateOutboundDestination(
          resolvedTargetUrl,
          options.networkAllow,
          policy,
          options.dnsLookup,
        );

        const crossOrigin =
          nextHop.parsedUrl.origin !== currentUrl.origin ||
          nextHop.parsedUrl.origin !== initialOrigin;
        if (crossOrigin) {
          currentHeaders = stripHeadersCrossOrigin(
            currentHeaders,
            resolved.headerName,
          );
        }

        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) &&
            currentMethod === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
          currentHeaders.delete("content-length");
          currentHeaders.delete("content-type");
        }

        currentUrl = nextHop.parsedUrl;
        currentProxy = nextHop.proxyRoute;
        redirectCount += 1;
      }
    } catch (error: unknown) {
      const sanitizedReason = redactSecretsForLog(error, knownSecrets);
      logger.error("scoped_fetch.failed", {
        correlationId,
        method: currentMethod,
        url: redactSecretsForLog(
          redactUrlForLog(currentUrl.toString()),
          knownSecrets,
        ),
        keyRef: resolved.keyRef,
        profileId: resolved.profileId,
        proxyUsed: currentProxy.redactedProxyUrl ?? "direct",
        redirectCount,
        durationMs: Date.now() - startedAt,
        reason: sanitizedReason,
      });

      if (error instanceof PluginHostError) {
        const safeMessage = redactSecretsForLog(error.message, knownSecrets);
        if (safeMessage === error.message) {
          throw error;
        }
        throw new PluginHostError(error.code, safeMessage);
      }

      if (error instanceof ScopedFetchError) {
        const safeMessage = redactSecretsForLog(error.message, knownSecrets);
        if (safeMessage === error.message) {
          throw error;
        }
        throw new ScopedFetchError(error.code, safeMessage);
      }

      if (error instanceof Error && error.name === "AbortError") {
        const safeMessage = redactSecretsForLog(error.message, knownSecrets);
        throw safeMessage === error.message
          ? error
          : new DOMException(safeMessage, "AbortError");
      }

      throw new ScopedFetchError("PROXY_OR_TLS_FAILED", sanitizedReason);
    }
  };
}

/**
 * Builds a policy-checked standard `fetch` wrapper for unauthenticated provider
 * calls. It applies the same pre-request destination validation, Air-Gap,
 * `networkAllow`, DNS-rebinding, TLS/proxy, and manual redirect validation as
 * `createHostScopedFetch` without decrypting or injecting any credential.
 *
 * Security invariants enforced on every call:
 * 1. Validates scheme, userinfo, Air-Gap, metadata/link-local, loopback/private
 *    DNS resolution, `networkAllow`, TLS CA, and proxy routing before transport.
 * 2. Forces manual redirect inspection and re-validates every redirect target.
 * 3. Strips sensitive headers on cross-origin redirect hops and logs only K-10
 *    redacted metadata.
 *
 * @param options `networkAllow`, enterprise policy, logger, transport, and DNS options.
 * @returns Policy-checked `ScopedStandardFetchFn`.
 * @throws {ScopedFetchError} At creation if TLS CA, proxy, or redirect config is invalid.
 */
export function createScopedStandardFetch(
  options: CreateScopedStandardFetchOptions,
): ScopedStandardFetchFn {
  const policy: EnterpriseNetworkPolicy = options.policy ?? {};
  const validatedTls = validateAndLoadCaPemBundle(policy.tls);
  validateProxyPolicy(policy.proxy);

  const maxRedirects = policy.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  if (
    !Number.isInteger(maxRedirects) ||
    maxRedirects < 0 ||
    maxRedirects > 20
  ) {
    throw new ScopedFetchError(
      "INVALID_PROXY_CONFIG",
      "policy.maxRedirects must be an integer between 0 and 20.",
    );
  }

  const transport = options.transport ?? defaultBunFetchTransport;
  const logger = options.logger ?? createK10SafeLogger();
  const correlationIdFactory =
    options.correlationIdFactory ?? (() => randomUUID());

  return async (url: string, init?: RequestInit): Promise<Response> => {
    const startedAt = Date.now();
    const correlationId = correlationIdFactory();
    const method = (init?.method ?? "GET").toUpperCase();

    if (init?.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }

    let initialRoute: {
      readonly parsedUrl: URL;
      readonly proxyRoute: ResolvedProxyRoute;
    };
    try {
      initialRoute = await validateOutboundDestination(
        url,
        options.networkAllow,
        policy,
        options.dnsLookup,
      );
    } catch (error: unknown) {
      logger.warn("scoped_fetch.denied", {
        correlationId,
        method,
        url: redactUrlForLog(url),
        reason: redactSecretsForLog(error),
      });
      throw error;
    }

    const redirectMode = init?.redirect ?? "follow";
    const initialOrigin = initialRoute.parsedUrl.origin;
    let currentUrl = initialRoute.parsedUrl;
    let currentProxy = initialRoute.proxyRoute;
    let currentMethod = method;
    let currentBody: RequestInit["body"] | undefined = init?.body;
    let currentHeaders = new Headers(init?.headers);
    let redirectCount = 0;

    try {
      while (true) {
        const response = await transport(currentUrl.toString(), {
          method: currentMethod,
          headers: currentHeaders,
          body: currentBody,
          signal: init?.signal,
          redirect: "manual",
          tls: validatedTls,
          proxyRoute: currentProxy,
        });

        const isRedirect = REDIRECT_STATUSES.has(response.status);
        const locationHeader = response.headers.get("location");
        if (!isRedirect || locationHeader === null) {
          logger.info("scoped_fetch.completed", {
            correlationId,
            method: currentMethod,
            url: redactUrlForLog(currentUrl.toString()),
            proxyUsed: currentProxy.redactedProxyUrl ?? "direct",
            proxyBypassed: currentProxy.bypassed,
            status: response.status,
            redirectCount,
            durationMs: Date.now() - startedAt,
          });
          return response;
        }

        if (redirectMode === "manual") {
          logger.info("scoped_fetch.redirect_manual", {
            correlationId,
            method: currentMethod,
            url: redactUrlForLog(currentUrl.toString()),
            status: response.status,
            durationMs: Date.now() - startedAt,
          });
          return response;
        }

        if (redirectMode === "error") {
          await response.body?.cancel();
          throw new PluginHostError(
            "NETWORK_NOT_ALLOWED",
            `Redirect blocked by redirect="error" policy from ${redactSecretsForLog(redactUrlForLog(currentUrl.toString()))}.`,
          );
        }

        if (redirectCount >= maxRedirects) {
          await response.body?.cancel();
          throw new ScopedFetchError(
            "REDIRECT_LIMIT_EXCEEDED",
            `Exceeded maximum redirect limit (${maxRedirects}).`,
          );
        }

        let resolvedTargetUrl: string;
        try {
          resolvedTargetUrl = new URL(locationHeader, currentUrl).toString();
        } catch {
          await response.body?.cancel();
          throw new PluginHostError(
            "NETWORK_NOT_ALLOWED",
            "Malformed redirect Location header rejected.",
          );
        }

        await response.body?.cancel();

        const nextHop = await validateOutboundDestination(
          resolvedTargetUrl,
          options.networkAllow,
          policy,
          options.dnsLookup,
        );

        const crossOrigin =
          nextHop.parsedUrl.origin !== currentUrl.origin ||
          nextHop.parsedUrl.origin !== initialOrigin;
        if (crossOrigin) {
          currentHeaders = stripHeadersOnCrossOrigin(currentHeaders);
        }

        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) &&
            currentMethod === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
          currentHeaders.delete("content-length");
          currentHeaders.delete("content-type");
        }

        currentUrl = nextHop.parsedUrl;
        currentProxy = nextHop.proxyRoute;
        redirectCount += 1;
      }
    } catch (error: unknown) {
      logger.error("scoped_fetch.failed", {
        correlationId,
        method: currentMethod,
        url: redactUrlForLog(currentUrl.toString()),
        proxyUsed: currentProxy.redactedProxyUrl ?? "direct",
        redirectCount,
        durationMs: Date.now() - startedAt,
        reason: redactSecretsForLog(error),
      });

      if (
        error instanceof PluginHostError ||
        error instanceof ScopedFetchError
      ) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      throw new ScopedFetchError(
        "PROXY_OR_TLS_FAILED",
        redactSecretsForLog(error),
      );
    }
  };
}
