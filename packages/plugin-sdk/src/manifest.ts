import type { CapabilityName } from "./capabilities.ts";

/** Supported plugin runtime roles within Kveria. */
export type PluginKind =
  "provider" | "ingestor" | "retriever" | "workbench-panel";

/** Authoritative manifest contract required of every official or third-party plugin. */
export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly entryPoint: string;
  readonly minKveriaVersion: string;
  readonly license: string;
  readonly capabilities: readonly CapabilityName[];
}

/** Validation report for a candidate `PluginManifest`. */
export interface ManifestValidationReport {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

const VALID_KINDS: ReadonlySet<PluginKind> = new Set([
  "provider",
  "ingestor",
  "retriever",
  "workbench-panel",
]);

const VALID_CAPABILITIES: ReadonlySet<string> = new Set<CapabilityName>([
  "vault:read",
  "vault:write",
  "llm:complete",
  "llm:embed",
  "network:outbound",
  "pty:spawn",
  "ui:panel",
]);

/**
 * Validates semantic versioning, identifier structure, relative entrypoint, and
 * declared capabilities on a `PluginManifest` before SHA-256 hash pinning.
 *
 * @param manifest Candidate plugin manifest object.
 * @returns Detailed validation result with diagnostic error strings.
 */
export function validatePluginManifest(
  manifest: PluginManifest,
): ManifestValidationReport {
  const errors: string[] = [];
  if (!/^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/.test(manifest.id)) {
    errors.push(`Invalid reverse-DNS plugin id: ${manifest.id}`);
  }
  if (manifest.name.trim().length === 0) {
    errors.push("Plugin name must be non-empty.");
  }
  if (!/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/.test(manifest.version)) {
    errors.push(`Invalid semver version: ${manifest.version}`);
  }
  if (!VALID_KINDS.has(manifest.kind)) {
    errors.push(`Unsupported plugin kind: ${String(manifest.kind)}`);
  }
  if (
    manifest.entryPoint.startsWith("/") ||
    manifest.entryPoint.includes("..")
  ) {
    errors.push(
      `entryPoint must stay relative inside the plugin package: ${manifest.entryPoint}`,
    );
  }
  if (manifest.license.trim().length === 0) {
    errors.push("SPDX license field must be specified.");
  }
  for (const cap of manifest.capabilities) {
    if (!VALID_CAPABILITIES.has(cap)) {
      errors.push(`Unknown capability declared: ${String(cap)}`);
    }
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}
