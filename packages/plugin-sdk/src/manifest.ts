import { ALL_CAPABILITY_NAMES, type CapabilityName } from "./capabilities.ts";
import type { PluginContributes } from "./extensions.ts";
import { validatePluginGraphDefaults } from "@kveria/core";
import { validatePluginCanvasNodesContribution } from "./canvas-nodes.ts";
import { validatePluginWorkflowNodesContribution } from "./workflow-nodes.ts";
import { validatePluginMotionNodesContribution } from "./motion-nodes.ts";
import { validatePluginThemesContribution } from "./themes.ts";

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
  /** Optional structured v0.1.0 extension contributions (`llmProviders`, `fileViewers`, `ingestors`, `tools`). */
  readonly contributes?: PluginContributes;
  /** Optional backwards-compatible alias of `contributes`. */
  readonly extensions?: PluginContributes;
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

const CONTRIBUTION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const FILE_EXTENSION_RE = /^\.[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;
const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const VALID_PANEL_KINDS: ReadonlySet<string> = new Set([
  "file-viewer",
  "custom-panel",
  "canvas-projection",
]);
const PROJECTION_METHOD_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const CANVAS_PROJECTION_MAX_TIMEOUT_MS = 30_000;
const CANVAS_PROJECTION_MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
const VALID_PROVIDER_DEPLOY_KINDS: ReadonlySet<string> = new Set([
  "local",
  "intranet",
  "cloud",
]);
const VALID_TOOL_OPERATION_KINDS: ReadonlySet<string> = new Set([
  "vault_read",
  "vault_write",
  "prompt_proposal",
  "process_spawn",
  "external_network",
]);

/**
 * Normalizes and merges optional `contributes` and `extensions` sections from
 * a plugin manifest into a single deterministic `PluginContributes` descriptor.
 *
 * Time Complexity: O(C), where C is total declared contributions.
 * Space Complexity: O(C).
 *
 * @param manifest Partial plugin manifest containing `contributes` or `extensions`.
 * @returns Merged `PluginContributes` descriptor with arrays when non-empty.
 */
export function resolvePluginContributes(
  manifest: Pick<PluginManifest, "contributes" | "extensions">,
): PluginContributes {
  const primary = manifest.contributes;
  const legacy = manifest.extensions;
  const llmProviders = [
    ...(primary?.llmProviders ?? []),
    ...(legacy?.llmProviders ?? []),
  ];
  const fileViewers = [
    ...(primary?.fileViewers ?? []),
    ...(legacy?.fileViewers ?? []),
  ];
  const ingestors = [
    ...(primary?.ingestors ?? []),
    ...(legacy?.ingestors ?? []),
  ];
  const tools = [...(primary?.tools ?? []), ...(legacy?.tools ?? [])];
  const canvasNodes = [
    ...(primary?.canvasNodes ?? []),
    ...(legacy?.canvasNodes ?? []),
  ];
  const workflowNodes = [
    ...(primary?.workflowNodes ?? []),
    ...(legacy?.workflowNodes ?? []),
  ];
  const motionNodes = [
    ...(primary?.motionNodes ?? []),
    ...(legacy?.motionNodes ?? []),
  ];
  const themes = [...(primary?.themes ?? []), ...(legacy?.themes ?? [])];
  const nodeStyleDefaults = {
    ...(legacy?.nodeStyleDefaults ?? {}),
    ...(primary?.nodeStyleDefaults ?? {}),
  };
  const layoutHints = {
    ...(legacy?.layoutHints ?? {}),
    ...(primary?.layoutHints ?? {}),
  };

  return {
    ...(llmProviders.length > 0 ? { llmProviders } : {}),
    ...(fileViewers.length > 0 ? { fileViewers } : {}),
    ...(ingestors.length > 0 ? { ingestors } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(canvasNodes.length > 0 ? { canvasNodes } : {}),
    ...(workflowNodes.length > 0 ? { workflowNodes } : {}),
    ...(motionNodes.length > 0 ? { motionNodes } : {}),
    ...(themes.length > 0 ? { themes } : {}),
    ...(Object.keys(nodeStyleDefaults).length > 0 ? { nodeStyleDefaults } : {}),
    ...(Object.keys(layoutHints).length > 0 ? { layoutHints } : {}),
  };
}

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

function hasForbiddenObjectKeys(value: unknown, depth = 0): boolean {
  if (depth > 12) {
    return true;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenObjectKeys(item, depth + 1));
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenObjectKeys(child, depth + 1)) {
      return true;
    }
  }
  return false;
}

function validateExtensionList(
  extensions: readonly string[] | undefined,
  label: string,
  errors: string[],
  allowEmpty = false,
): void {
  if (!Array.isArray(extensions)) {
    errors.push(`${label} must be an array of file extensions.`);
    return;
  }
  if (!allowEmpty && extensions.length === 0) {
    errors.push(`${label} must specify at least one file extension.`);
    return;
  }
  const seen = new Set<string>();
  for (const rawExt of extensions) {
    if (typeof rawExt !== "string" || !FILE_EXTENSION_RE.test(rawExt)) {
      errors.push(
        `${label} contains invalid file extension: ${String(rawExt)}`,
      );
      continue;
    }
    const lower = rawExt.toLowerCase();
    if (seen.has(lower)) {
      errors.push(`${label} contains duplicate extension: ${lower}`);
      continue;
    }
    seen.add(lower);
  }
}

function validateContributesSection(
  contributes: PluginContributes | undefined,
  fieldName: "contributes" | "extensions",
  declaredCapabilities: ReadonlySet<string>,
  networkAllow: readonly string[] | undefined,
  errors: string[],
): void {
  if (contributes === undefined) {
    return;
  }
  if (
    typeof contributes !== "object" ||
    contributes === null ||
    Array.isArray(contributes)
  ) {
    errors.push(`${fieldName} must be an object when present.`);
    return;
  }
  if (hasForbiddenObjectKeys(contributes)) {
    errors.push(`${fieldName} contains forbidden prototype key.`);
    return;
  }

  if (contributes.llmProviders !== undefined) {
    const rawProviders: unknown = contributes.llmProviders;
    if (!Array.isArray(rawProviders)) {
      errors.push(`${fieldName}.llmProviders must be an array.`);
    } else {
      const seenIds = new Set<string>();
      for (const item of rawProviders as readonly unknown[]) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          errors.push(
            `${fieldName}.llmProviders entries must be plain objects.`,
          );
          continue;
        }
        const provider = item as Record<string, unknown>;
        const providerId = provider.id;
        const providerLabel = provider.label;
        const providerModels = provider.models;
        const providerKind = provider.kind;
        if (
          typeof providerId !== "string" ||
          !CONTRIBUTION_ID_RE.test(providerId)
        ) {
          errors.push(
            `Invalid ${fieldName}.llmProviders id: ${typeof providerId === "string" ? providerId : typeof providerId}`,
          );
        } else if (seenIds.has(providerId)) {
          errors.push(`Duplicate ${fieldName}.llmProviders id: ${providerId}`);
        } else {
          seenIds.add(providerId);
        }
        const safeIdLabel =
          typeof providerId === "string" ? providerId : "unknown";
        if (
          typeof providerLabel !== "string" ||
          providerLabel.trim().length === 0
        ) {
          errors.push(
            `${fieldName}.llmProviders "${safeIdLabel}" label must be non-empty.`,
          );
        }
        if (
          !Array.isArray(providerModels) ||
          providerModels.length === 0 ||
          (providerModels as readonly unknown[]).some(
            (m) => typeof m !== "string" || m.trim().length === 0,
          )
        ) {
          errors.push(
            `${fieldName}.llmProviders "${safeIdLabel}" must declare at least one non-empty model.`,
          );
        }
        if (
          providerKind !== undefined &&
          (typeof providerKind !== "string" ||
            !VALID_PROVIDER_DEPLOY_KINDS.has(providerKind))
        ) {
          errors.push(
            `Unsupported ${fieldName}.llmProviders kind "${typeof providerKind === "string" ? providerKind : typeof providerKind}" for "${safeIdLabel}".`,
          );
        }
      }
    }
  }

  if (contributes.fileViewers !== undefined) {
    const rawViewers: unknown = contributes.fileViewers;
    if (!Array.isArray(rawViewers)) {
      errors.push(`${fieldName}.fileViewers must be an array.`);
    } else {
      const seenIds = new Set<string>();
      for (const item of rawViewers as readonly unknown[]) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          errors.push(
            `${fieldName}.fileViewers entries must be plain objects.`,
          );
          continue;
        }
        const viewer = item as Record<string, unknown>;
        const viewerId = viewer.id;
        const viewerLabel = viewer.label;
        const viewerPanelKind = viewer.panelKind;
        if (
          typeof viewerId !== "string" ||
          !CONTRIBUTION_ID_RE.test(viewerId)
        ) {
          errors.push(
            `Invalid ${fieldName}.fileViewers id: ${typeof viewerId === "string" ? viewerId : typeof viewerId}`,
          );
        } else if (seenIds.has(viewerId)) {
          errors.push(`Duplicate ${fieldName}.fileViewers id: ${viewerId}`);
        } else {
          seenIds.add(viewerId);
        }
        const safeIdLabel = typeof viewerId === "string" ? viewerId : "unknown";
        if (
          typeof viewerLabel !== "string" ||
          viewerLabel.trim().length === 0
        ) {
          errors.push(
            `${fieldName}.fileViewers "${safeIdLabel}" label must be non-empty.`,
          );
        }
        if (
          typeof viewerPanelKind !== "string" ||
          !VALID_PANEL_KINDS.has(viewerPanelKind)
        ) {
          errors.push(
            `Unsupported ${fieldName}.fileViewers panelKind "${typeof viewerPanelKind === "string" ? viewerPanelKind : typeof viewerPanelKind}" for "${safeIdLabel}".`,
          );
        }
        validateExtensionList(
          viewer.extensions as readonly string[] | undefined,
          `${fieldName}.fileViewers["${safeIdLabel}"].extensions`,
          errors,
        );
        if (viewer.projection !== undefined) {
          if (
            typeof viewer.projection !== "object" ||
            viewer.projection === null ||
            Array.isArray(viewer.projection)
          ) {
            errors.push(
              `${fieldName}.fileViewers["${safeIdLabel}"].projection must be a plain object.`,
            );
          } else {
            const projection = viewer.projection as Record<string, unknown>;
            const projectionPath = `${fieldName}.fileViewers["${safeIdLabel}"].projection`;
            if (
              projection.method !== undefined &&
              (typeof projection.method !== "string" ||
                !PROJECTION_METHOD_RE.test(projection.method))
            ) {
              errors.push(
                `${projectionPath}.method must be a safe RPC method token.`,
              );
            }
            if (
              projection.timeoutMs !== undefined &&
              (typeof projection.timeoutMs !== "number" ||
                !Number.isInteger(projection.timeoutMs) ||
                projection.timeoutMs < 100 ||
                projection.timeoutMs > CANVAS_PROJECTION_MAX_TIMEOUT_MS)
            ) {
              errors.push(
                `${projectionPath}.timeoutMs must be an integer between 100 and ${CANVAS_PROJECTION_MAX_TIMEOUT_MS}.`,
              );
            }
            if (
              projection.maxPayloadBytes !== undefined &&
              (typeof projection.maxPayloadBytes !== "number" ||
                !Number.isInteger(projection.maxPayloadBytes) ||
                projection.maxPayloadBytes < 1024 ||
                projection.maxPayloadBytes >
                  CANVAS_PROJECTION_MAX_PAYLOAD_BYTES)
            ) {
              errors.push(
                `${projectionPath}.maxPayloadBytes must be an integer between 1024 and ${CANVAS_PROJECTION_MAX_PAYLOAD_BYTES}.`,
              );
            }
            for (const key of Object.keys(projection)) {
              if (
                key !== "method" &&
                key !== "timeoutMs" &&
                key !== "maxPayloadBytes" &&
                !FORBIDDEN_OBJECT_KEYS.has(key)
              ) {
                errors.push(
                  `${projectionPath} contains unsupported field "${key}".`,
                );
              }
              if (FORBIDDEN_OBJECT_KEYS.has(key)) {
                errors.push(
                  `${projectionPath} contains forbidden key "${key}".`,
                );
              }
            }
          }
        }
      }
    }
  }

  if (contributes.ingestors !== undefined) {
    const rawIngestors: unknown = contributes.ingestors;
    if (!Array.isArray(rawIngestors)) {
      errors.push(`${fieldName}.ingestors must be an array.`);
    } else {
      const seenIds = new Set<string>();
      for (const item of rawIngestors as readonly unknown[]) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          errors.push(`${fieldName}.ingestors entries must be plain objects.`);
          continue;
        }
        const ingestor = item as Record<string, unknown>;
        const ingestorId = ingestor.id;
        const ingestorExtensions = ingestor.extensions;
        const ingestorMediaTypes = ingestor.mediaTypes;
        if (
          typeof ingestorId !== "string" ||
          !CONTRIBUTION_ID_RE.test(ingestorId)
        ) {
          errors.push(
            `Invalid ${fieldName}.ingestors id: ${typeof ingestorId === "string" ? ingestorId : typeof ingestorId}`,
          );
        } else if (seenIds.has(ingestorId)) {
          errors.push(`Duplicate ${fieldName}.ingestors id: ${ingestorId}`);
        } else {
          seenIds.add(ingestorId);
        }
        const safeIdLabel =
          typeof ingestorId === "string" ? ingestorId : "unknown";
        const hasExt =
          Array.isArray(ingestorExtensions) && ingestorExtensions.length > 0;
        const hasMime =
          Array.isArray(ingestorMediaTypes) && ingestorMediaTypes.length > 0;
        if (!hasExt && !hasMime) {
          errors.push(
            `${fieldName}.ingestors "${safeIdLabel}" must declare at least one extension or mediaType.`,
          );
        }
        if (ingestorExtensions !== undefined) {
          validateExtensionList(
            ingestorExtensions as readonly string[] | undefined,
            `${fieldName}.ingestors["${safeIdLabel}"].extensions`,
            errors,
            true,
          );
        }
        if (
          !Array.isArray(ingestorMediaTypes) ||
          (ingestorMediaTypes as readonly unknown[]).some(
            (m) => typeof m !== "string" || m.trim().length === 0,
          )
        ) {
          errors.push(
            `${fieldName}.ingestors "${safeIdLabel}" mediaTypes must be an array of non-empty strings.`,
          );
        }
      }
    }
  }

  if (contributes.tools !== undefined) {
    const rawTools: unknown = contributes.tools;
    if (!Array.isArray(rawTools)) {
      errors.push(`${fieldName}.tools must be an array.`);
    } else {
      const seenNames = new Set<string>();
      for (const item of rawTools as readonly unknown[]) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          errors.push(`${fieldName}.tools entries must be plain objects.`);
          continue;
        }
        const tool = item as Record<string, unknown>;
        const toolName = tool.name;
        const toolDescription = tool.description;
        const toolInputSchema = tool.inputSchema;
        const toolOpKind = tool.operationKind;
        const toolCaps = tool.requiredCapabilities;
        if (
          typeof toolName !== "string" ||
          !CONTRIBUTION_ID_RE.test(toolName)
        ) {
          errors.push(
            `Invalid ${fieldName}.tools name: ${typeof toolName === "string" ? toolName : typeof toolName}`,
          );
        } else if (seenNames.has(toolName)) {
          errors.push(`Duplicate ${fieldName}.tools name: ${toolName}`);
        } else {
          seenNames.add(toolName);
        }
        const safeNameLabel =
          typeof toolName === "string" ? toolName : "unknown";
        if (
          typeof toolDescription !== "string" ||
          toolDescription.trim().length === 0
        ) {
          errors.push(
            `${fieldName}.tools "${safeNameLabel}" description must be non-empty.`,
          );
        }
        if (
          typeof toolInputSchema !== "object" ||
          toolInputSchema === null ||
          Array.isArray(toolInputSchema)
        ) {
          errors.push(
            `${fieldName}.tools "${safeNameLabel}" inputSchema must be a plain object.`,
          );
        }
        if (
          toolOpKind !== undefined &&
          (typeof toolOpKind !== "string" ||
            !VALID_TOOL_OPERATION_KINDS.has(toolOpKind))
        ) {
          errors.push(
            `Unsupported ${fieldName}.tools operationKind "${typeof toolOpKind === "string" ? toolOpKind : typeof toolOpKind}" for "${safeNameLabel}".`,
          );
        }
        if (!Array.isArray(toolCaps)) {
          errors.push(
            `${fieldName}.tools "${safeNameLabel}" requiredCapabilities must be an array.`,
          );
        } else {
          for (const cap of toolCaps as readonly unknown[]) {
            if (typeof cap !== "string" || !VALID_CAPABILITIES.has(cap)) {
              errors.push(
                `Unknown capability "${typeof cap === "string" ? cap : typeof cap}" in ${fieldName}.tools "${safeNameLabel}".`,
              );
            } else if (!declaredCapabilities.has(cap)) {
              errors.push(
                `${fieldName}.tools "${safeNameLabel}" requires undeclared capability "${cap}" missing from manifest.capabilities.`,
              );
            }
          }
        }
      }
    }
  }
  if (contributes.canvasNodes !== undefined) {
    const canvasNodesReport = validatePluginCanvasNodesContribution(
      contributes.canvasNodes,
      fieldName,
      declaredCapabilities,
    );
    for (const error of canvasNodesReport.errors) {
      errors.push(error);
    }
  }
  if (contributes.workflowNodes !== undefined) {
    const workflowNodesReport = validatePluginWorkflowNodesContribution(
      contributes.workflowNodes,
      fieldName,
      declaredCapabilities,
      { ...(networkAllow !== undefined ? { networkAllow } : {}) },
    );
    for (const error of workflowNodesReport.errors) {
      errors.push(error);
    }
  }
  if (contributes.motionNodes !== undefined) {
    const motionNodesReport = validatePluginMotionNodesContribution(
      contributes.motionNodes,
      fieldName,
      declaredCapabilities,
      { ...(networkAllow !== undefined ? { networkAllow } : {}) },
    );
    for (const error of motionNodesReport.errors) {
      errors.push(error);
    }
  }
  if (contributes.themes !== undefined) {
    const themesReport = validatePluginThemesContribution(
      contributes.themes,
      fieldName,
      declaredCapabilities,
    );
    for (const error of themesReport.errors) {
      errors.push(error);
    }
  }
  if (contributes.nodeStyleDefaults !== undefined) {
    const rawDefaults: unknown = contributes.nodeStyleDefaults;
    if (
      typeof rawDefaults !== "object" ||
      rawDefaults === null ||
      Array.isArray(rawDefaults)
    ) {
      errors.push(`${fieldName}.nodeStyleDefaults must be an object.`);
    }
  }
  if (contributes.layoutHints !== undefined) {
    const rawHints: unknown = contributes.layoutHints;
    if (
      typeof rawHints !== "object" ||
      rawHints === null ||
      Array.isArray(rawHints)
    ) {
      errors.push(`${fieldName}.layoutHints must be an object.`);
    }
  }
  if (
    (contributes.nodeStyleDefaults !== undefined &&
      typeof contributes.nodeStyleDefaults === "object" &&
      contributes.nodeStyleDefaults !== null &&
      !Array.isArray(contributes.nodeStyleDefaults)) ||
    (contributes.layoutHints !== undefined &&
      typeof contributes.layoutHints === "object" &&
      contributes.layoutHints !== null &&
      !Array.isArray(contributes.layoutHints))
  ) {
    const graphDefaults = validatePluginGraphDefaults(
      contributes.nodeStyleDefaults,
      contributes.layoutHints,
    );
    for (const error of graphDefaults.errors) {
      errors.push(`${fieldName}.${error}`);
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
  validateContributesSection(
    manifest.contributes,
    "contributes",
    declaredCapabilities,
    manifest.networkAllow,
    errors,
  );
  validateContributesSection(
    manifest.extensions,
    "extensions",
    declaredCapabilities,
    manifest.networkAllow,
    errors,
  );

  if (manifest.contributes !== undefined && manifest.extensions !== undefined) {
    const merged = resolvePluginContributes(manifest);
    const checkMergedDupes = (
      items: readonly { readonly id: string }[] | undefined,
      label: string,
    ): void => {
      if (items === undefined) {
        return;
      }
      const seen = new Set<string>();
      for (const item of items) {
        if (seen.has(item.id)) {
          errors.push(
            `Duplicate ${label} id "${item.id}" across contributes and extensions.`,
          );
        }
        seen.add(item.id);
      }
    };
    checkMergedDupes(merged.llmProviders, "llmProviders");
    checkMergedDupes(merged.fileViewers, "fileViewers");
    checkMergedDupes(merged.ingestors, "ingestors");
    if (merged.tools !== undefined) {
      const seenTools = new Set<string>();
      for (const tool of merged.tools) {
        if (seenTools.has(tool.name)) {
          errors.push(
            `Duplicate tools name "${tool.name}" across contributes and extensions.`,
          );
        }
        seenTools.add(tool.name);
      }
    }
    if (merged.canvasNodes !== undefined) {
      const seenNodes = new Set<string>();
      for (const node of merged.canvasNodes) {
        const key = `${node.type}@${node.typeVersion}`;
        if (seenNodes.has(key)) {
          errors.push(
            `Duplicate canvasNodes definition "${key}" across contributes and extensions.`,
          );
        }
        seenNodes.add(key);
      }
    }
    if (merged.workflowNodes !== undefined) {
      const seenNodes = new Set<string>();
      for (const node of merged.workflowNodes) {
        const key = `${node.type}@${node.typeVersion}`;
        if (seenNodes.has(key)) {
          errors.push(
            `Duplicate workflowNodes definition "${key}" across contributes and extensions.`,
          );
        }
        seenNodes.add(key);
      }
    }
    if (merged.motionNodes !== undefined) {
      const seenNodes = new Set<string>();
      for (const node of merged.motionNodes) {
        const key = `${node.type}@${node.typeVersion}`;
        if (seenNodes.has(key)) {
          errors.push(
            `Duplicate motionNodes definition "${key}" across contributes and extensions.`,
          );
        }
        seenNodes.add(key);
      }
    }
    if (merged.themes !== undefined) {
      const seenThemes = new Set<string>();
      for (const theme of merged.themes) {
        if (seenThemes.has(theme.id)) {
          errors.push(
            `Duplicate themes id "${theme.id}" across contributes and extensions.`,
          );
        }
        seenThemes.add(theme.id);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
