import type { EnvMap } from "../paths.ts";

/** Disallowed ephemeral package-runner executable basenames for subprocess launch. */
export const DISALLOWED_SUBPROCESS_RUNNERS: ReadonlySet<string> = new Set([
  "npx",
  "npx.cmd",
  "npx.exe",
  "bunx",
  "bunx.cmd",
  "bunx.exe",
  "uvx",
  "uvx.cmd",
  "uvx.exe",
  "pipx",
  "pipx.cmd",
  "pipx.exe",
]);

/** Default non-secret environment variable names inherited by scrubbed subprocesses. */
export const DEFAULT_SAFE_SUBPROCESS_ENV_KEYS: ReadonlySet<string> = new Set([
  "KVERIA_CONFIG_PATH",
  "KVERIA_VAULT_PATH",
  "KVERIA_DATA_PATH",
  "KVERIA_STATE_PATH",
  "KVERIA_CACHE_PATH",
  "PATH",
  "HOME",
  "LANG",
  "LC_ALL",
]);

const SINGLE_SECRET_ENV_SEGMENTS: ReadonlySet<string> = new Set([
  "SECRET",
  "TOKEN",
  "PASSWORD",
  "PASSWD",
  "CREDENTIAL",
  "CREDENTIALS",
  "COOKIE",
  "APIKEY",
]);

const ADJACENT_SECRET_ENV_PAIRS: ReadonlySet<string> = new Set([
  "API_KEY",
  "PRIVATE_KEY",
  "AUTH_KEY",
  "ACCESS_KEY",
]);

const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const SHELL_METACHAR_SET: ReadonlySet<string> = new Set([
  ";",
  "&",
  "|",
  "`",
  "$",
  "(",
  ")",
  "<",
  ">",
  "\n",
  "\r",
  "'",
  '"',
  "\0",
]);

/** Structured validation error code emitted by subprocess/URL guard utilities. */
export type SubprocessGuardErrorCode =
  | "INVALID_COMMAND"
  | "DISALLOWED_RUNNER"
  | "INVALID_ENV"
  | "INVALID_URL"
  | "AIR_GAPPED_BLOCKED"
  | "DOMAIN_NOT_ALLOWED";

/** Error thrown when subprocess commands, args, env, or remote endpoints fail security checks. */
export class SubprocessGuardError extends Error {
  /** Machine-readable guard failure classification. */
  readonly code: SubprocessGuardErrorCode;

  /**
   * Constructs a `SubprocessGuardError`.
   *
   * @param code Stable guard failure classification.
   * @param message Plain-language diagnostic message without secrets.
   */
  constructor(code: SubprocessGuardErrorCode, message: string) {
    super(message);
    this.name = "SubprocessGuardError";
    this.code = code;
  }
}

/** Options accepted by `scrubSubprocessEnv`. */
export interface ScrubSubprocessEnvOptions {
  /** Explicit extra environment variable names permitted through scrubbing. */
  readonly allowedEnvKeys?: readonly string[];
  /** Optional explicit per-server environment overrides validated before merging. */
  readonly extraEnv?: Readonly<Record<string, string>>;
  /**
   * When `true` (default), secret-named variables are permitted if and only if
   * explicitly listed in `allowedEnvKeys`. When `false`, secret-named keys are
   * always stripped even if present in `allowedEnvKeys`.
   */
  readonly allowAllowlistedSecrets?: boolean;
}

/** Options accepted by `validateRemoteEndpointUrl`. */
export interface ValidateRemoteEndpointUrlOptions {
  /** Explicit host, `*.domain.tld`, IPv4, or IPv4 CIDR allowlist (with optional `:port`). */
  readonly allowedDomains?: readonly string[];
  /** When `true`, blocks all non-loopback remote endpoints. */
  readonly airGappedIntranetOnly?: boolean;
}

/**
 * Extracts the lowercase executable basename from a command name or path.
 *
 * Time Complexity: O(L), where L is `command.length`.
 * Space Complexity: O(L).
 *
 * @param command Executable name or filesystem path.
 * @returns Lowercase basename without directory components.
 */
export function extractCommandBasename(command: string): string {
  const parts = command.split(/[\\/]+/);
  return (parts[parts.length - 1] ?? command).toLowerCase();
}

/**
 * Checks whether `value` contains shell metacharacters or NUL bytes.
 *
 * Time Complexity: O(N), where N is `value.length`.
 * Space Complexity: O(1).
 *
 * @param value Candidate command or argument string.
 * @returns `true` if any disallowed metacharacter or NUL byte is present.
 */
export function hasShellMetacharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (SHELL_METACHAR_SET.has(value[i]!)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an executable command string is non-empty, free of shell
 * metacharacters/NUL bytes, and not a disallowed ephemeral runner (`npx`, `bunx`,
 * `uvx`, `pipx`).
 *
 * Time Complexity: O(L), where L is `command.length`.
 * Space Complexity: O(L).
 *
 * @param command Candidate executable name or path.
 * @param fieldLabel Human-readable label used in error messages.
 * @returns Trimmed validated command string.
 * @throws {SubprocessGuardError} With `INVALID_COMMAND` or `DISALLOWED_RUNNER`.
 */
export function assertSafeSubprocessCommand(
  command: string,
  fieldLabel = "command",
): string {
  const trimmed = command.trim();
  if (trimmed.length === 0) {
    throw new SubprocessGuardError(
      "INVALID_COMMAND",
      `${fieldLabel} must be a non-empty executable name or path.`,
    );
  }
  if (hasShellMetacharacters(trimmed)) {
    throw new SubprocessGuardError(
      "INVALID_COMMAND",
      `${fieldLabel} contains disallowed shell metacharacters or control bytes.`,
    );
  }
  const base = extractCommandBasename(trimmed);
  if (DISALLOWED_SUBPROCESS_RUNNERS.has(base)) {
    throw new SubprocessGuardError(
      "DISALLOWED_RUNNER",
      `${fieldLabel} forbids on-the-fly runner "${base}".`,
    );
  }
  return trimmed;
}

/**
 * Validates that every CLI argument is free of shell metacharacters and NUL bytes.
 *
 * Time Complexity: O(A * M), where A is `args.length` and M is average arg length.
 * Space Complexity: O(A).
 *
 * @param args Argument vector passed to `spawn(..., { shell: false })`.
 * @param fieldLabel Human-readable label used in error messages.
 * @returns Defensive readonly copy of validated argument strings.
 * @throws {SubprocessGuardError} With `INVALID_COMMAND` if any argument is unsafe.
 */
export function assertSafeSubprocessArgs(
  args: readonly string[],
  fieldLabel = "args",
): readonly string[] {
  const validated: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (hasShellMetacharacters(arg)) {
      throw new SubprocessGuardError(
        "INVALID_COMMAND",
        `${fieldLabel}[${i}] contains disallowed shell metacharacters or control bytes.`,
      );
    }
    validated.push(arg);
  }
  return validated;
}

/**
 * Checks whether an environment variable name follows secret naming conventions
 * (`*_API_KEY`, `*_SECRET`, `*_TOKEN`, `*_PASSWORD`, `*_PRIVATE_KEY`, etc.)
 * using an `O(K)` token scan without backtracking regular expressions.
 *
 * Time Complexity: O(K), where K is `key.length`.
 * Space Complexity: O(K).
 *
 * @param key Environment variable name.
 * @returns `true` when the key is classified as a secret credential name.
 */
export function isSecretEnvKeyName(key: string): boolean {
  const segments = key.trim().toUpperCase().split("_");
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (SINGLE_SECRET_ENV_SEGMENTS.has(seg)) {
      return true;
    }
    if (i + 1 < segments.length) {
      const pair = `${seg}_${segments[i + 1]!}`;
      if (ADJACENT_SECRET_ENV_PAIRS.has(pair)) {
        return true;
      }
    }
  }
  return false;
}

function isSafeEnvKeyFormat(key: string): boolean {
  if (key.length === 0 || FORBIDDEN_RECORD_KEYS.has(key)) {
    return false;
  }
  for (let i = 0; i < key.length; i += 1) {
    const code = key.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || key[i] === "=") {
      return false;
    }
  }
  return true;
}

/**
 * Scrubs an environment map to retain only safe Kveria/XDG/POSIX variables plus
 * explicitly allowlisted keys. Secret-named keys (`*_API_KEY`, `*_SECRET`,
 * `*_TOKEN`, etc.) are always stripped unless explicitly listed in
 * `options.allowedEnvKeys` (and `allowAllowlistedSecrets !== false`).
 *
 * Time Complexity: O(E + X), where E is inherited env size and X is `extraEnv` size.
 * Space Complexity: O(E + X).
 *
 * @param env Base process environment dictionary (defaults to `process.env`).
 * @param options Allowlist and explicit per-server override options.
 * @returns Clean, prototype-safe environment object for subprocess execution.
 * @throws {SubprocessGuardError} With `INVALID_ENV` if `extraEnv` contains NUL bytes or forbidden keys.
 */
export function scrubSubprocessEnv(
  env: EnvMap = process.env,
  options: ScrubSubprocessEnvOptions = {},
): Record<string, string> {
  const allowAllowlistedSecrets = options.allowAllowlistedSecrets !== false;
  const allowSet = new Set(
    (options.allowedEnvKeys ?? [])
      .map((k) => k.trim())
      .filter((k) => k.length > 0 && isSafeEnvKeyFormat(k)),
  );

  const sanitized: Record<string, string> = {};

  const isKeyPermitted = (key: string): boolean => {
    if (!isSafeEnvKeyFormat(key)) {
      return false;
    }
    if (isSecretEnvKeyName(key)) {
      return allowAllowlistedSecrets && allowSet.has(key);
    }
    if (DEFAULT_SAFE_SUBPROCESS_ENV_KEYS.has(key) || key.startsWith("XDG_")) {
      return true;
    }
    return allowSet.has(key);
  };

  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || value.includes("\0")) {
      continue;
    }
    if (isKeyPermitted(key)) {
      Object.defineProperty(sanitized, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  if (options.extraEnv !== undefined) {
    for (const [key, value] of Object.entries(options.extraEnv)) {
      if (!isSafeEnvKeyFormat(key)) {
        throw new SubprocessGuardError(
          "INVALID_ENV",
          `Invalid environment variable name "${key}".`,
        );
      }
      if (typeof value !== "string" || value.includes("\0")) {
        throw new SubprocessGuardError(
          "INVALID_ENV",
          `Environment variable "${key}" contains an invalid value or NUL byte.`,
        );
      }
      if (
        isSecretEnvKeyName(key) &&
        !(allowAllowlistedSecrets && allowSet.has(key))
      ) {
        continue;
      }
      Object.defineProperty(sanitized, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return sanitized;
}

/**
 * Checks whether `hostname` refers to a local loopback interface (`localhost`,
 * `127.0.0.1`, `::1`, or `[::1]`).
 *
 * Time Complexity: O(L), where L is `hostname.length`.
 * Space Complexity: O(L).
 *
 * @param hostname URL hostname string.
 * @returns `true` if `hostname` is a local loopback address.
 */
export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

type ParsedDomainRule =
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

function isDecimalDigits(text: string): boolean {
  if (text.length === 0) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x30 || code > 0x39) {
      return false;
    }
  }
  return true;
}

function parseIpv4ToUint32(rawHost: string): number | null {
  const parts = rawHost.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let acc = 0;
  for (const part of parts) {
    if (!isDecimalDigits(part) || part.length > 3) {
      return null;
    }
    if (part.length > 1 && part.startsWith("0")) {
      return null;
    }
    const octet = Number.parseInt(part, 10);
    if (octet < 0 || octet > 255) {
      return null;
    }
    acc = ((acc << 8) | octet) >>> 0;
  }
  return acc;
}

function isValidDnsLabel(label: string): boolean {
  if (label.length === 0 || label.length > 63) {
    return false;
  }
  for (let i = 0; i < label.length; i += 1) {
    const ch = label[i]!;
    const isAlnum = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9");
    if (isAlnum) {
      continue;
    }
    if (ch === "-" && i > 0 && i < label.length - 1) {
      continue;
    }
    return false;
  }
  return true;
}

function isValidDnsHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 2) {
    return false;
  }
  if (!labels.every(isValidDnsLabel)) {
    return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  for (let i = 0; i < tld.length; i += 1) {
    if (tld[i]! >= "a" && tld[i]! <= "z") {
      return true;
    }
  }
  return false;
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
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Invalid allowedDomains rule: "${rawRule}".`,
    );
  }

  if (trimmed.startsWith("[")) {
    const closeBracket = trimmed.indexOf("]");
    if (closeBracket === -1) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Malformed IPv6 host in allowedDomains rule: "${rawRule}".`,
      );
    }
    const hostPart = trimmed.slice(0, closeBracket + 1);
    const rest = trimmed.slice(closeBracket + 1);
    if (rest.length === 0) {
      return { hostPart };
    }
    if (!rest.startsWith(":")) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Malformed port suffix in allowedDomains rule: "${rawRule}".`,
      );
    }
    const portStr = rest.slice(1);
    if (!isDecimalDigits(portStr) || portStr.length > 5) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Invalid port in allowedDomains rule: "${rawRule}".`,
      );
    }
    const port = Number.parseInt(portStr, 10);
    if (port < 1 || port > 65_535) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Out-of-range port in allowedDomains rule: "${rawRule}".`,
      );
    }
    return { hostPart, port };
  }

  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx === -1) {
    return { hostPart: trimmed };
  }
  if (trimmed.indexOf(":") !== colonIdx) {
    // Bare IPv6 address such as "::1" without port.
    return { hostPart: `[${trimmed}]` };
  }

  const hostPart = trimmed.slice(0, colonIdx);
  const portStr = trimmed.slice(colonIdx + 1);
  if (!isDecimalDigits(portStr) || portStr.length > 5) {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Invalid port in allowedDomains rule: "${rawRule}".`,
    );
  }
  const port = Number.parseInt(portStr, 10);
  if (port < 1 || port > 65_535) {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Out-of-range port in allowedDomains rule: "${rawRule}".`,
    );
  }
  return { hostPart, port };
}

function parseDomainRule(rawRule: string): ParsedDomainRule {
  const { hostPart, port } = splitHostAndOptionalPort(rawRule);
  if (hostPart.length === 0 || hostPart === "*") {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Overly broad or empty allowedDomains rule: "${rawRule}".`,
    );
  }

  if (hostPart.includes("/")) {
    const slashParts = hostPart.split("/");
    if (slashParts.length !== 2) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Malformed CIDR in allowedDomains rule: "${rawRule}".`,
      );
    }
    const ipInt = parseIpv4ToUint32(slashParts[0] ?? "");
    const prefixStr = slashParts[1] ?? "";
    if (ipInt === null || !isDecimalDigits(prefixStr) || prefixStr.length > 2) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Invalid IPv4 CIDR in allowedDomains rule: "${rawRule}".`,
      );
    }
    const prefix = Number.parseInt(prefixStr, 10);
    if (prefix < 1 || prefix > 32) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `CIDR prefix must be between 1 and 32 in allowedDomains rule: "${rawRule}".`,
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
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Invalid wildcard domain in allowedDomains rule: "${rawRule}".`,
      );
    }
    return { kind: "wildcard-host", suffix, port };
  }

  if (hostPart.includes("*")) {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Wildcard must appear only as leading "*." in allowedDomains rule: "${rawRule}".`,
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

  if (
    hostPart !== "localhost" &&
    hostPart !== "[::1]" &&
    !isValidDnsHostname(hostPart)
  ) {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Invalid hostname in allowedDomains rule: "${rawRule}".`,
    );
  }

  return { kind: "exact-host", host: hostPart, port };
}

function matchesParsedDomainRule(
  hostname: string,
  effectivePort: number,
  targetIpv4: number | null,
  rule: ParsedDomainRule,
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
 * Validates a remote HTTP(S) endpoint URL against scheme/userinfo rules,
 * Air-Gapped intranet-only lockout, and optional `allowedDomains` allowlist.
 * When `allowedDomains` is omitted, only loopback hosts are permitted (fail-closed
 * for external domains). When `allowedDomains` is supplied (including `[]`),
 * the endpoint must match at least one allowlist rule.
 *
 * Time Complexity: O(R), where R is `allowedDomains.length`.
 * Space Complexity: O(R).
 *
 * @param rawUrl Candidate remote endpoint URL.
 * @param options Domain allowlist and Air-Gapped mode flags.
 * @returns Validated `URL` instance.
 * @throws {SubprocessGuardError} With `INVALID_URL`, `AIR_GAPPED_BLOCKED`, or `DOMAIN_NOT_ALLOWED`.
 */
export function validateRemoteEndpointUrl(
  rawUrl: string,
  options: ValidateRemoteEndpointUrlOptions = {},
): URL {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    throw new SubprocessGuardError(
      "INVALID_URL",
      "Remote endpoint URL must be non-empty and free of NUL bytes.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SubprocessGuardError(
      "INVALID_URL",
      `Malformed remote endpoint URL: "${trimmed}".`,
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new SubprocessGuardError(
      "INVALID_URL",
      `Unsupported remote endpoint scheme "${parsed.protocol}"; expected http: or https:.`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new SubprocessGuardError(
      "INVALID_URL",
      "Remote endpoint URLs with embedded userinfo credentials are forbidden.",
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (options.airGappedIntranetOnly === true && !isLoopbackHostname(hostname)) {
    throw new SubprocessGuardError(
      "AIR_GAPPED_BLOCKED",
      `Remote host "${hostname}" is blocked while Air-Gapped mode is active.`,
    );
  }

  if (options.allowedDomains === undefined) {
    if (!isLoopbackHostname(hostname)) {
      throw new SubprocessGuardError(
        "DOMAIN_NOT_ALLOWED",
        `Remote host "${hostname}" is not permitted because no allowedDomains allowlist is configured.`,
      );
    }
    return parsed;
  }

  if (options.allowedDomains.length === 0) {
    throw new SubprocessGuardError(
      "DOMAIN_NOT_ALLOWED",
      `Remote host "${hostname}" denied because allowedDomains allowlist is empty.`,
    );
  }

  const effectivePort =
    parsed.port !== ""
      ? Number.parseInt(parsed.port, 10)
      : parsed.protocol === "https:"
        ? 443
        : 80;
  const targetIpv4 = parseIpv4ToUint32(hostname);

  for (const rawRule of options.allowedDomains) {
    const rule = parseDomainRule(rawRule);
    if (matchesParsedDomainRule(hostname, effectivePort, targetIpv4, rule)) {
      return parsed;
    }
  }

  throw new SubprocessGuardError(
    "DOMAIN_NOT_ALLOWED",
    `Remote host "${hostname}" is outside the allowedDomains allowlist.`,
  );
}
