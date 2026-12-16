/** Deployment classification inferred from an OpenAI-compatible endpoint URL. */
export type ProviderDeploymentTier = "local" | "intranet" | "cloud";

/** Machine-readable endpoint validation error code. */
export type ProviderEndpointValidationErrorCode =
  | "endpoint_required"
  | "invalid_url"
  | "unsupported_scheme"
  | "embedded_credentials";

/** Successful provider endpoint validation outcome. */
export interface ProviderEndpointValidationOk {
  readonly ok: true;
  readonly endpointUrl: string;
  readonly tier: ProviderDeploymentTier;
}

/** Failed provider endpoint validation outcome. */
export interface ProviderEndpointValidationFailure {
  readonly ok: false;
  readonly code: ProviderEndpointValidationErrorCode;
}

/** Result of validating and classifying a provider endpoint URL. */
export type ProviderEndpointValidationResult =
  ProviderEndpointValidationOk | ProviderEndpointValidationFailure;

function parseIpv4Octets(hostname: string): readonly number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (match === null) {
    return null;
  }
  const octets = match.slice(1).map((part) => Number.parseInt(part, 10));
  if (
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null;
  }
  return octets;
}

function classifyEndpointHost(rawHostname: string): ProviderDeploymentTier {
  const host = rawHostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return "local";
  }
  const octets = parseIpv4Octets(host);
  if (octets !== null) {
    const [a, b] = [octets[0]!, octets[1]!];
    if (a === 127 || a === 0) {
      return "local";
    }
    if (
      a === 10 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return "intranet";
    }
  }
  if (
    host.includes(":") &&
    (host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb"))
  ) {
    return "intranet";
  }
  return "cloud";
}

/**
 * Validates an OpenAI-compatible provider endpoint URL and classifies its
 * deployment boundary (`local`, `intranet`, or `cloud`).
 *
 * @param endpointUrl Candidate endpoint URL.
 * @returns Normalized endpoint and deployment tier, or a safe error code.
 */
export function validateProviderEndpointUrl(
  endpointUrl: string,
): ProviderEndpointValidationResult {
  const trimmed = endpointUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: "endpoint_required" };
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return { ok: false, code: "invalid_url" };
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: "invalid_url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "unsupported_scheme" };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, code: "embedded_credentials" };
  }
  return {
    ok: true,
    endpointUrl: trimmed,
    tier: classifyEndpointHost(parsed.hostname),
  };
}

/**
 * Classifies a validated endpoint URL into its deployment boundary. Invalid
 * URLs fail closed as `cloud`.
 *
 * @param endpointUrl Provider endpoint URL.
 * @returns Deployment tier (`local`, `intranet`, or `cloud`).
 */
export function classifyProviderEndpointTier(
  endpointUrl: string,
): ProviderDeploymentTier {
  const result = validateProviderEndpointUrl(endpointUrl);
  return result.ok ? result.tier : "cloud";
}
