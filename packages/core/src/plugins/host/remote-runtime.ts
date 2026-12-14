import {
  resolveInvocationTimeoutMs,
  toDiagnosticMessage,
} from "./confinement.ts";
import {
  PluginHostError,
  type PluginInvokeRequest,
  type PluginRuntimeAdapter,
  type PluginRuntimeHealth,
  type RegisteredPluginConfig,
} from "./types.ts";

const IPV4_OCTET_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const PORT_RE = /^\d{1,5}$/;
const DNS_LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidDnsHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 2) {
    return false;
  }
  if (!labels.every((label) => DNS_LABEL_RE.test(label))) {
    return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  return /[a-z]/.test(tld);
}

type ParsedAllowRule =
  | {
      readonly kind: "cidr";
      readonly networkInt: number;
      readonly maskInt: number;
      readonly port?: number;
    }
  | {
      readonly kind: "exact-host";
      readonly host: string;
      readonly port?: number;
    }
  | {
      readonly kind: "wildcard-host";
      readonly suffix: string;
      readonly port?: number;
    };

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

function splitHostAndOptionalPort(rawRule: string): {
  readonly hostPart: string;
  readonly port?: number;
} {
  const trimmed = rawRule.trim().toLowerCase();
  if (
    trimmed.length === 0 ||
    (trimmed.includes("/") && !trimmed.includes("."))
  ) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Invalid networkAllow rule: "${rawRule}".`,
    );
  }

  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx === -1) {
    return { hostPart: trimmed };
  }

  // Reject bare IPv6 brackets without explicit handling or malformed colons.
  if (trimmed.indexOf(":") !== colonIdx) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Unsupported host/port syntax in networkAllow rule: "${rawRule}".`,
    );
  }

  const hostPart = trimmed.slice(0, colonIdx);
  const portStr = trimmed.slice(colonIdx + 1);
  if (!PORT_RE.test(portStr)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Invalid port in networkAllow rule: "${rawRule}".`,
    );
  }

  const port = Number.parseInt(portStr, 10);
  if (port < 1 || port > 65_535) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Out-of-range port in networkAllow rule: "${rawRule}".`,
    );
  }

  return { hostPart, port };
}

function parseNetworkAllowRule(rawRule: string): ParsedAllowRule {
  const { hostPart, port } = splitHostAndOptionalPort(rawRule);
  if (hostPart.length === 0 || hostPart === "*") {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Overly broad or empty networkAllow rule: "${rawRule}".`,
    );
  }

  if (hostPart.includes("/")) {
    const slashParts = hostPart.split("/");
    if (slashParts.length !== 2) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Malformed CIDR in networkAllow rule: "${rawRule}".`,
      );
    }
    const ipStr = slashParts[0] ?? "";
    const prefixStr = slashParts[1] ?? "";
    const ipInt = parseIpv4ToUint32(ipStr);
    if (ipInt === null || !/^\d{1,2}$/.test(prefixStr)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Invalid IPv4 CIDR in networkAllow rule: "${rawRule}".`,
      );
    }
    const prefix = Number.parseInt(prefixStr, 10);
    if (prefix < 1 || prefix > 32) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `CIDR prefix must be between 1 and 32 in networkAllow rule: "${rawRule}".`,
      );
    }
    const maskInt =
      prefix === 32 ? 0xffff_ffff : (0xffff_ffff << (32 - prefix)) >>> 0;
    return {
      kind: "cidr",
      networkInt: (ipInt & maskInt) >>> 0,
      maskInt,
      port,
    };
  }

  if (hostPart.startsWith("*.")) {
    const suffix = hostPart.slice(2);
    if (!isValidDnsHostname(suffix)) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Invalid wildcard domain in networkAllow rule: "${rawRule}".`,
      );
    }
    return {
      kind: "wildcard-host",
      suffix,
      port,
    };
  }

  if (hostPart.includes("*")) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Wildcard must appear only as leading "*." in networkAllow rule: "${rawRule}".`,
    );
  }

  const ipv4Int = parseIpv4ToUint32(hostPart);
  if (ipv4Int !== null) {
    return {
      kind: "cidr",
      networkInt: ipv4Int,
      maskInt: 0xffff_ffff,
      port,
    };
  }

  if (hostPart !== "localhost" && !isValidDnsHostname(hostPart)) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Invalid hostname in networkAllow rule: "${rawRule}".`,
    );
  }

  return {
    kind: "exact-host",
    host: hostPart,
    port,
  };
}

function matchesParsedRule(
  hostname: string,
  effectivePort: number,
  targetIpv4: number | null,
  rule: ParsedAllowRule,
): boolean {
  if (rule.port !== undefined && rule.port !== effectivePort) {
    return false;
  }

  switch (rule.kind) {
    case "cidr":
      return (
        targetIpv4 !== null &&
        (targetIpv4 & rule.maskInt) >>> 0 === rule.networkInt
      );
    case "exact-host":
      return hostname === rule.host;
    case "wildcard-host":
      return (
        hostname.length > rule.suffix.length + 1 &&
        hostname.endsWith(`.${rule.suffix}`)
      );
  }
}

/**
 * Validates whether a target URL is permitted by a plugin's `networkAllow`
 * allowlist, rejecting non-HTTP(S) schemes, embedded credentials, and SSRF
 * destinations outside exact hostnames, `*.domain.tld` wildcards, IPv4s, or
 * IPv4 CIDRs (with optional `:port` constraints).
 *
 * Time Complexity: O(R), where R is `networkAllow.length`.
 * Space Complexity: O(R).
 *
 * @param targetUrl Target URL requested by the plugin.
 * @param networkAllow Non-empty list of host, wildcard, or IPv4 CIDR allowlist entries.
 * @returns Parsed `URL` instance when allowed.
 * @throws {PluginHostError} With `NETWORK_NOT_ALLOWED` or `INVALID_PLUGIN_CONFIG`.
 */
export function assertUrlAllowedByNetworkAllow(
  targetUrl: string,
  networkAllow: readonly string[],
): URL {
  if (networkAllow.length === 0) {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      "Outbound network access denied because networkAllow is empty.",
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw new PluginHostError(
      "NETWORK_NOT_ALLOWED",
      `Malformed outbound URL rejected: ${targetUrl}`,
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

  const hostname = parsedUrl.hostname.toLowerCase();
  const effectivePort =
    parsedUrl.port !== ""
      ? Number.parseInt(parsedUrl.port, 10)
      : parsedUrl.protocol === "https:"
        ? 443
        : 80;
  const targetIpv4 = parseIpv4ToUint32(hostname);

  const rules = networkAllow.map(parseNetworkAllowRule);
  for (const rule of rules) {
    if (matchesParsedRule(hostname, effectivePort, targetIpv4, rule)) {
      return parsedUrl;
    }
  }

  throw new PluginHostError(
    "NETWORK_NOT_ALLOWED",
    `Destination "${hostname}:${effectivePort}" is not in plugin networkAllow allowlist.`,
  );
}

/** Options accepted by `RemoteRuntime`. */
export interface RemoteRuntimeOptions {
  /** Registered plugin configuration, allowlist, credentials, and `fetchFor`. */
  readonly config: RegisteredPluginConfig;
  /** Optional host-level default timeout in milliseconds. */
  readonly defaultTimeoutMs?: number;
}

/**
 * Isolated remote HTTP/connector plugin runtime that enforces `network:outbound`,
 * validates every outbound URL against `manifest.networkAllow` before dispatch,
 * and delegates HTTP execution exclusively to the host-owned `fetchFor` broker.
 */
export class RemoteRuntime implements PluginRuntimeAdapter {
  /** Runtime kind identifier. */
  readonly runtime = "remote" as const;

  private readonly config: RegisteredPluginConfig;
  private readonly defaultTimeoutMs?: number;
  private health: PluginRuntimeHealth = "idle";

  /**
   * Creates a `RemoteRuntime` instance.
   *
   * @param options Plugin config and timeout defaults.
   */
  constructor(options: RemoteRuntimeOptions) {
    this.config = options.config;
    this.defaultTimeoutMs = options.defaultTimeoutMs;
  }

  /**
   * Returns the current health state of the remote plugin adapter.
   *
   * @returns Current `PluginRuntimeHealth`.
   */
  getHealth(): PluginRuntimeHealth {
    return this.health;
  }

  /**
   * Validates remote runtime preconditions (`network:outbound`, non-empty
   * `networkAllow` rules, `credentials`, and `fetchFor`) before marking running.
   *
   * Time Complexity: O(R), where R is `networkAllow.length`.
   * Space Complexity: O(R).
   *
   * @throws {PluginHostError} If capability, allowlist, or host broker configuration is invalid.
   */
  start(): Promise<void> {
    if (this.health === "running") {
      return Promise.resolve();
    }
    if (this.health !== "idle") {
      return Promise.reject(
        new PluginHostError(
          "PLUGIN_UNHEALTHY",
          `Cannot start remote plugin "${this.config.manifest.id}" in state "${this.health}".`,
        ),
      );
    }

    if (this.config.manifest.runtime !== "remote") {
      return Promise.reject(
        new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `RemoteRuntime requires manifest.runtime === "remote" (got "${String(this.config.manifest.runtime)}").`,
        ),
      );
    }
    if (!this.config.manifest.capabilities.includes("network:outbound")) {
      return Promise.reject(
        new PluginHostError(
          "CAPABILITY_DENIED",
          `Remote plugin "${this.config.manifest.id}" must declare "network:outbound".`,
          {
            blockingLayer: "manifestDeclared",
            reasonCode: "CAPABILITY_NOT_DECLARED",
          },
        ),
      );
    }
    const networkAllow = this.config.manifest.networkAllow;
    if (networkAllow === undefined || networkAllow.length === 0) {
      return Promise.reject(
        new PluginHostError(
          "NETWORK_NOT_ALLOWED",
          `Remote plugin "${this.config.manifest.id}" requires a non-empty networkAllow allowlist.`,
        ),
      );
    }

    for (const rule of networkAllow) {
      parseNetworkAllowRule(rule);
    }

    if (
      this.config.fetchFor === undefined ||
      this.config.credentials === undefined
    ) {
      return Promise.reject(
        new PluginHostError(
          "INVALID_PLUGIN_CONFIG",
          `Remote plugin "${this.config.manifest.id}" requires both "fetchFor" and "credentials".`,
        ),
      );
    }

    this.health = "running";
    return Promise.resolve();
  }

  /**
   * Validates the requested URL against `manifest.networkAllow` and forwards
   * the request through `fetchFor(credentials, url, init)` with timeout abort.
   *
   * Time Complexity: O(R) allowlist validation plus remote HTTP latency.
   * Space Complexity: O(R) plus response body size.
   *
   * @param request Invocation payload containing `params.url` and optional HTTP fields.
   * @returns Serialized HTTP response summary (`status`, `ok`, `headers`, `body`).
   * @throws {PluginHostError} On SSRF/allowlist violation, timeout, or fetch failure.
   */
  async invoke(request: PluginInvokeRequest): Promise<unknown> {
    if (this.health !== "running") {
      throw new PluginHostError(
        "PLUGIN_UNHEALTHY",
        `Remote plugin "${this.config.manifest.id}" is not running (health: ${this.health}).`,
      );
    }
    if (
      this.config.fetchFor === undefined ||
      this.config.credentials === undefined
    ) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Remote plugin "${this.config.manifest.id}" is missing fetchFor or credentials.`,
      );
    }

    if (this.config.offlineMode === true) {
      throw new PluginHostError(
        "NETWORK_NOT_ALLOWED",
        `Remote plugin "${this.config.manifest.id}" cannot perform outbound network calls in offline mode.`,
        {
          blockingLayer: "runtimeSandboxPassed",
          reasonCode: "OFFLINE_MODE_BLOCKED",
        },
      );
    }

    const rawUrl = request.params?.url;
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
      throw new PluginHostError(
        "INVALID_PLUGIN_CONFIG",
        `Remote invocation "${request.method}" requires a non-empty string "params.url".`,
      );
    }

    const networkAllow = this.config.manifest.networkAllow ?? [];
    const parsedUrl = assertUrlAllowedByNetworkAllow(rawUrl, networkAllow);

    const timeoutMs = resolveInvocationTimeoutMs(
      request.timeoutMs,
      this.config.defaultTimeoutMs,
      this.defaultTimeoutMs,
    );

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const httpMethod =
      typeof request.params?.httpMethod === "string"
        ? request.params.httpMethod
        : "GET";
    const headers =
      typeof request.params?.headers === "object" &&
      request.params.headers !== null &&
      !Array.isArray(request.params.headers)
        ? (request.params.headers as Record<string, string>)
        : undefined;
    const body =
      typeof request.params?.body === "string"
        ? request.params.body
        : undefined;

    try {
      const response = await this.config.fetchFor(
        this.config.credentials,
        parsedUrl.toString(),
        {
          method: httpMethod,
          headers,
          body,
          redirect: "error",
          signal: controller.signal,
        },
      );
      const responseBody = await response.text();
      return {
        status: response.status,
        ok: response.ok,
        headers: Object.fromEntries(response.headers.entries()),
        body: responseBody,
      };
    } catch (error) {
      if (timedOut) {
        throw new PluginHostError(
          "RUNTIME_TIMEOUT",
          `Remote plugin "${this.config.manifest.id}" timed out after ${timeoutMs}ms.`,
          { cause: error },
        );
      }
      if (error instanceof PluginHostError) {
        throw error;
      }
      throw new PluginHostError(
        "RUNTIME_CRASHED",
        `Remote fetch failed for plugin "${this.config.manifest.id}": ${toDiagnosticMessage(error)}`,
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Stops the remote runtime adapter.
   *
   * Time Complexity: O(1).
   * Space Complexity: O(1).
   */
  dispose(): Promise<void> {
    this.health = "stopped";
    return Promise.resolve();
  }
}
