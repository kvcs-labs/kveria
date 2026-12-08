import type { LocaleId } from "../i18n/index.ts";

/** Supported appearance modes in user profiles. */
export type ThemeMode = "system" | "light" | "dark";

/** External directory reference aggregated into a Vault without file duplication. */
export interface SourceRef {
  readonly id: string;
  readonly label: string;
  readonly rootUri: string;
  readonly includeGlobs: readonly string[];
  readonly excludeGlobs: readonly string[];
}

/** Centralized Vault manifest (`*.vault.jsonc`) descriptor. */
export interface VaultManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly relocationHint: "prompt" | "update-manifest";
  readonly sources: readonly SourceRef[];
  readonly kvcsCommitHorizon?: number;
}

/** Default LLM provider descriptor stored inside a user profile. */
export interface LlmProviderBinding {
  readonly id: string;
  readonly kind: "builtin" | "plugin";
  readonly modelId: string;
  readonly endpointUrl: string;
  readonly credentialKeyRef: string;
}

/** User profile document persisted under `$KVERIA_CONFIG_PATH/profiles/<id>/profile.json`. */
export interface ProfileConfig {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly vimPreviewEnabled: boolean;
  readonly recentVaultIds: readonly string[];
  readonly activeProviderId?: string;
  readonly providers: readonly LlmProviderBinding[];
  readonly keymapOverrides: Readonly<Record<string, string>>;
}

/** Validation outcome for a `VaultManifest` payload. */
export interface VaultValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/** Input options accepted when creating a new default profile. */
export interface CreateDefaultProfileOptions {
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly createdAt?: string;
}

/**
 * Builds the zero-config Default Profile created only after onboarding completes.
 * Contains no hardcoded host filesystem paths or API credentials.
 *
 * @param options Initial language and theme selected by the user.
 * @returns Validated `ProfileConfig` ready to persist under `profiles/default/`.
 */
export function createDefaultProfile(
  options: CreateDefaultProfileOptions,
): ProfileConfig {
  return {
    schemaVersion: 1,
    id: "default",
    locale: options.locale,
    theme: options.theme,
    vimPreviewEnabled: false,
    recentVaultIds: [],
    providers: [],
    keymapOverrides: {},
  };
}

/**
 * Generates an optional starter Vault manifest after onboarding completes.
 *
 * @param name Human-friendly display name for the Vault.
 * @param rootUri Parameterized root URI or environment-backed reference (`$KVERIA_VAULT_PATH/quickstart`).
 * @param createdAt Optional ISO-8601 timestamp override for deterministic testing.
 * @returns Initialized `VaultManifest` referencing text and markdown sources.
 * @throws {Error} If `name` or `rootUri` is empty.
 */
export function createQuickstartVaultManifest(
  name: string,
  rootUri: string,
  createdAt = new Date().toISOString(),
): VaultManifest {
  const cleanName = name.trim();
  const cleanUri = rootUri.trim();
  if (cleanName.length === 0 || cleanUri.length === 0) {
    throw new Error("Vault name and rootUri must be non-empty.");
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return {
    schemaVersion: 1,
    id: slug.length > 0 ? slug : "quickstart-vault",
    name: cleanName,
    createdAt,
    relocationHint: "prompt",
    sources: [
      {
        id: "primary-notes",
        label: "Notes",
        rootUri: cleanUri,
        includeGlobs: ["**/*.md", "**/*.txt"],
        excludeGlobs: ["**/.git/**", "**/node_modules/**"],
      },
    ],
  };
}

/**
 * Validates the structural invariants of a `VaultManifest` object.
 * Ensures schema version, identifiers, and non-empty source URI references.
 *
 * @param input Parsed manifest object to verify.
 * @returns Validation result enumerating all schema violations.
 */
export function validateVaultManifest(
  input: VaultManifest,
): VaultValidationResult {
  const errors: string[] = [];
  if (input.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: ${String(input.schemaVersion)}`);
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(input.id)) {
    errors.push(`Invalid Vault id: ${input.id}`);
  }
  if (input.name.trim().length === 0) {
    errors.push("Vault name must be non-empty.");
  }
  if (input.sources.length === 0) {
    errors.push("Vault manifest must declare at least one SourceRef.");
  }
  const seenSourceIds = new Set<string>();
  for (const src of input.sources) {
    if (src.id.trim().length === 0) {
      errors.push("SourceRef id must be non-empty.");
    } else if (seenSourceIds.has(src.id)) {
      errors.push(`Duplicate SourceRef id: ${src.id}`);
    } else {
      seenSourceIds.add(src.id);
    }
    if (src.rootUri.trim().length === 0) {
      errors.push(`SourceRef ${src.id} must define rootUri.`);
    }
  }
  if (
    input.kvcsCommitHorizon !== undefined &&
    (!Number.isInteger(input.kvcsCommitHorizon) || input.kvcsCommitHorizon < 0)
  ) {
    errors.push("kvcsCommitHorizon must be a non-negative integer.");
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}
