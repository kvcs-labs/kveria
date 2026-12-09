import { ALL_CAPABILITY_NAMES, type CapabilityName } from "./capabilities.ts";

/** Supported plugin runtime roles within Kveria. */
export type PluginKind =
  "provider" | "ingestor" | "retriever" | "workbench-panel";

/** Supported plugin execution runtimes within Kveria. */
export type PluginRuntime = "js-utility" | "wasm" | "sidecar" | "remote";

/** Default execution runtime assumed when `PluginManifest.runtime` is omitted. */
export const DEFAULT_PLUGIN_RUNTIME: PluginRuntime = "js-utility";

/** Canonical list of supported plugin execution runtimes. */
export const SUPPORTED_PLUGIN_RUNTIMES: readonly PluginRuntime[] = [
  "js-utility",
  "wasm",
  "sidecar",
  "remote",
];

/** Supported target OS/architecture tuples for native or sidecar plugins. */
export type PluginPlatform =
  | "linux-x64"
  | "linux-arm64"
  | "darwin-x64"
  | "darwin-arm64"
  | "win32-x64"
  | "win32-arm64";

/** Canonical list of supported target OS/architecture tuples. */
export const SUPPORTED_PLUGIN_PLATFORMS: readonly PluginPlatform[] = [
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64",
  "win32-arm64",
];

/** Authoritative manifest contract required of every official or third-party plugin. */
export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly runtime?: PluginRuntime;
  readonly platforms?: readonly string[];
  readonly entryPoint: string;
  readonly minKveriaVersion: string;
  readonly license: string;
  readonly capabilities: readonly CapabilityName[];
  readonly networkAllow?: readonly string[];
}

/** Validation report for a candidate `PluginManifest`. */
export interface ManifestValidationReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;
const LICENSE_CHAR_RE = /^[A-Za-z0-9.\-+() ]+$/;
const SPDX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9.-]*\+?$/;
const SPDX_OPERATORS = new Set(["AND", "OR", "WITH"]);
const DNS_LABEL_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const IPV4_OCTET_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const CIDR_PREFIX_RE = /^(3[0-2]|[12]?\d)$/;
const PORT_RE = /^[1-9]\d{0,4}$/;

const VALID_KINDS: ReadonlySet<PluginKind> = new Set([
  "provider",
  "ingestor",
  "retriever",
  "workbench-panel",
]);

const VALID_RUNTIMES: ReadonlySet<string> = new Set<PluginRuntime>(
  SUPPORTED_PLUGIN_RUNTIMES,
);

const VALID_PLATFORMS: ReadonlySet<string> = new Set<PluginPlatform>(
  SUPPORTED_PLUGIN_PLATFORMS,
);

const VALID_CAPABILITIES: ReadonlySet<string> = new Set<CapabilityName>(
  ALL_CAPABILITY_NAMES,
);

/**
 * Resolves the effective execution runtime for a manifest, defaulting to
 * `DEFAULT_PLUGIN_RUNTIME` (`"js-utility"`) when `runtime` is omitted.
 *
 * @param manifest Partial manifest containing an optional `runtime` field.
 * @returns Effective `PluginRuntime` for the plugin.
 */
export function resolvePluginRuntime(
  manifest: Pick<PluginManifest, "runtime">,
): PluginRuntime {
  return manifest.runtime ?? DEFAULT_PLUGIN_RUNTIME;
}

function isValidLicense(license: string): boolean {
  if (!LICENSE_CHAR_RE.test(license)) {
    return false;
  }
  const trimmed = license.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed === "PROPRIETARY") {
    return true;
  }
  if (/\(\s*\)/.test(trimmed)) {
    return false;
  }

  const tokens = trimmed
    .replaceAll("(", " ( ")
    .replaceAll(")", " ) ")
    .trim()
    .split(/\s+/);
  let parenDepth = 0;
  let expectOperand = true;

  for (const token of tokens) {
    if (expectOperand) {
      if (token === "(") {
        parenDepth += 1;
        continue;
      }
      if (
        token === ")" ||
        SPDX_OPERATORS.has(token) ||
        !SPDX_ID_RE.test(token)
      ) {
        return false;
      }
      expectOperand = false;
      continue;
    }

    if (token === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) {
        return false;
      }
      continue;
    }
    if (SPDX_OPERATORS.has(token)) {
      expectOperand = true;
      continue;
    }
    return false;
  }

  return parenDepth === 0 && !expectOperand;
}

function isValidPort(portStr: string): boolean {
  if (!PORT_RE.test(portStr)) {
    return false;
  }
  const port = Number(portStr);
  return port >= 1 && port <= 65535;
}

function isValidIpv4(host: string): boolean {
  const octets = host.split(".");
  return (
    octets.length === 4 && octets.every((octet) => IPV4_OCTET_RE.test(octet))
  );
}

function isValidHostname(host: string): boolean {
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
  return /[a-zA-Z]/.test(tld);
}

function isValidNetworkAllowEntry(entry: string): boolean {
  if (
    entry.length === 0 ||
    /\s/.test(entry) ||
    entry.includes("://") ||
    entry === "*"
  ) {
    return false;
  }

  if (entry.includes("/")) {
    const cidrParts = entry.split("/");
    if (cidrParts.length !== 2) {
      return false;
    }
    const [ip, prefix] = cidrParts;
    return (
      ip !== undefined &&
      prefix !== undefined &&
      isValidIpv4(ip) &&
      CIDR_PREFIX_RE.test(prefix)
    );
  }

  const colonParts = entry.split(":");
  if (colonParts.length > 2) {
    return false;
  }
  const host = colonParts[0] ?? "";
  const port = colonParts[1];
  if (port !== undefined && !isValidPort(port)) {
    return false;
  }

  if (host === "localhost" || isValidIpv4(host) || isValidHostname(host)) {
    return true;
  }
  if (host.startsWith("*.")) {
    return isValidHostname(host.slice(2));
  }
  return false;
}

function validateEntryPoint(entryPoint: string, errors: string[]): void {
  if (
    entryPoint.trim().length === 0 ||
    entryPoint.startsWith("/") ||
    entryPoint.includes("..") ||
    entryPoint.includes("\\") ||
    WINDOWS_DRIVE_RE.test(entryPoint)
  ) {
    errors.push(
      `entryPoint must stay relative inside the plugin package: ${entryPoint}`,
    );
  }
}

function validatePlatforms(
  platforms: readonly string[] | undefined,
  errors: string[],
): void {
  if (platforms === undefined) {
    return;
  }
  const seen = new Set<string>();
  for (const platform of platforms) {
    if (!VALID_PLATFORMS.has(platform)) {
      errors.push(`Unsupported plugin platform target: ${String(platform)}`);
      continue;
    }
    if (seen.has(platform)) {
      errors.push(`Duplicate plugin platform target: ${platform}`);
      continue;
    }
    seen.add(platform);
  }
}

function validateCapabilities(
  capabilities: readonly CapabilityName[],
  errors: string[],
): ReadonlySet<string> {
  const seen = new Set<string>();
  for (const cap of capabilities) {
    if (!VALID_CAPABILITIES.has(cap)) {
      errors.push(`Unknown capability declared: ${String(cap)}`);
      continue;
    }
    if (seen.has(cap)) {
      errors.push(`Duplicate capability declared: ${cap}`);
      continue;
    }
    seen.add(cap);
  }
  return seen;
}

function validateRuntimeInvariants(
  effectiveRuntime: PluginRuntime | undefined,
  declaredCapabilities: ReadonlySet<string>,
  networkAllow: readonly string[] | undefined,
  errors: string[],
): void {
  if (effectiveRuntime === undefined) {
    return;
  }
  const hasProcessSpawn = declaredCapabilities.has("process:spawn");
  if (effectiveRuntime === "sidecar" && !hasProcessSpawn) {
    errors.push(
      'Sidecar runtime plugins must declare the "process:spawn" capability.',
    );
  }
  if (hasProcessSpawn && effectiveRuntime !== "sidecar") {
    errors.push(
      `Capability "process:spawn" is only permitted for "sidecar" runtime plugins (got "${effectiveRuntime}").`,
    );
  }
  if (effectiveRuntime === "remote") {
    if (!declaredCapabilities.has("network:outbound")) {
      errors.push(
        'Remote runtime plugins must declare the "network:outbound" capability.',
      );
    }
    if (networkAllow === undefined || networkAllow.length === 0) {
      errors.push(
        "Remote runtime plugins must specify a non-empty networkAllow allowlist.",
      );
    }
  }
}

function validateNetworkAllow(
  networkAllow: readonly string[] | undefined,
  declaredCapabilities: ReadonlySet<string>,
  errors: string[],
): void {
  if (networkAllow === undefined) {
    return;
  }
  if (
    networkAllow.length > 0 &&
    !declaredCapabilities.has("network:outbound")
  ) {
    errors.push(
      'networkAllow entries require declaring the "network:outbound" capability.',
    );
  }
  const seen = new Set<string>();
  for (const entry of networkAllow) {
    if (!isValidNetworkAllowEntry(entry)) {
      errors.push(`Invalid networkAllow allowlist entry: ${String(entry)}`);
      continue;
    }
    if (seen.has(entry)) {
      errors.push(`Duplicate networkAllow allowlist entry: ${entry}`);
      continue;
    }
    seen.add(entry);
  }
}

/**
 * Validates semantic versioning, identifier structure, runtime invariants,
 * platform targets, relative entrypoint, license expression, declared
 * capabilities, and network allowlists on a `PluginManifest` before SHA-256
 * hash pinning.
 *
 * @param manifest Candidate plugin manifest object.
 * @returns Detailed validation result with diagnostic error strings.
 */
export function validatePluginManifest(
  manifest: PluginManifest,
): ManifestValidationReport {
  const errors: string[] = [];

  if (!PLUGIN_ID_RE.test(manifest.id)) {
    errors.push(`Invalid reverse-DNS plugin id: ${manifest.id}`);
  }
  if (manifest.name.trim().length === 0) {
    errors.push("Plugin name must be non-empty.");
  }
  if (!SEMVER_RE.test(manifest.version)) {
    errors.push(`Invalid semver version: ${manifest.version}`);
  }
  if (!SEMVER_RE.test(manifest.minKveriaVersion)) {
    errors.push(
      `Invalid semver minKveriaVersion: ${manifest.minKveriaVersion}`,
    );
  }
  if (!VALID_KINDS.has(manifest.kind)) {
    errors.push(`Unsupported plugin kind: ${String(manifest.kind)}`);
  }

  let effectiveRuntime: PluginRuntime | undefined = DEFAULT_PLUGIN_RUNTIME;
  if (manifest.runtime !== undefined) {
    if (VALID_RUNTIMES.has(manifest.runtime)) {
      effectiveRuntime = resolvePluginRuntime(manifest);
    } else {
      effectiveRuntime = undefined;
      errors.push(`Unsupported plugin runtime: ${String(manifest.runtime)}`);
    }
  }

  validatePlatforms(manifest.platforms, errors);
  validateEntryPoint(manifest.entryPoint, errors);

  if (!isValidLicense(manifest.license)) {
    errors.push(
      `License must be "PROPRIETARY" or a valid SPDX expression: ${manifest.license}`,
    );
  }

  const declaredCapabilities = validateCapabilities(
    manifest.capabilities,
    errors,
  );
  validateRuntimeInvariants(
    effectiveRuntime,
    declaredCapabilities,
    manifest.networkAllow,
    errors,
  );
  validateNetworkAllow(manifest.networkAllow, declaredCapabilities, errors);

  return {
    valid: errors.length === 0,
    errors,
  };
}
