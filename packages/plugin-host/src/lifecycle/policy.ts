import type { CapabilityGrantMode } from "@kveria/core";
import { PluginHostError, type PluginHostManifest } from "../host/types.ts";
import type {
  CapabilityConsentSummaryItem,
  CapabilityEscalationReport,
  EffectivePluginPolicy,
  ProfilePluginEntry,
  ProfilePluginPolicyConfig,
  VaultPluginOverride,
  VaultPluginPolicyConfig,
} from "./types.ts";

const GRANT_RANK: Readonly<Record<CapabilityGrantMode, number>> = {
  deny: 0,
  prompt: 1,
  allow: 2,
};

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const CAPABILITY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "vault:read":
    "Can read files in your Vault (never copies or modifies files).",
  "vault:write":
    "Can create, edit, or organize files inside your writable Vault folders.",
  "llm:complete":
    "Can send selected text or context to a configured AI model for completion.",
  "llm:embed":
    "Can generate semantic vector embeddings for content inside your Vault.",
  "network:outbound":
    "Can connect to manifest-approved external network hosts via the host broker.",
  "process:spawn":
    "Can run a verified local helper process and communicate over stdio.",
  "pty:spawn":
    "Can run local terminal commands inside an interactive developer pane.",
  "ui:panel": "Can render custom views and panels inside the Kveria workbench.",
  "ui:theme":
    "Can contribute safe token-only desktop appearance themes to the workbench.",
};

function getSafeRecordEntry<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  if (record === undefined || FORBIDDEN_KEYS.has(key)) {
    return undefined;
  }
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function dedupeStrings(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const trimmed = item.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

/**
 * Returns a plain-language English description for a symbolic capability name,
 * suitable for rendering one-shot or escalation consent prompts.
 *
 * Time Complexity: O(H), where H is `networkAllow?.length ?? 0`.
 * Space Complexity: O(H).
 *
 * @param capability Symbolic capability identifier (e.g. `"vault:read"`).
 * @param networkAllow Optional outbound host allowlist declared by the plugin manifest.
 * @returns Plain-language explanation of the permission.
 */
export function describeCapabilityPlainLanguage(
  capability: string,
  networkAllow?: readonly string[],
): string {
  if (capability === "network:outbound" && networkAllow !== undefined) {
    const cleanHosts = dedupeStrings(networkAllow);
    if (cleanHosts.length > 0) {
      return `Can connect to ${cleanHosts.join(", ")} via the host broker.`;
    }
  }
  const known = getSafeRecordEntry(CAPABILITY_DESCRIPTIONS, capability);
  if (known !== undefined) {
    return known;
  }
  return `Can use declared plugin capability "${capability}".`;
}

/**
 * Resolves the effective Vault-scoped plugin policy by strictly intersecting
 * `ProfilePluginPolicyConfig` defaults with `VaultPluginPolicyConfig` overrides.
 * Vault overrides can disable a Profile-enabled plugin, narrow grants, or
 * confine `allowedSourceRefIds`, and can NEVER escalate above Profile grants.
 *
 * Time Complexity: O(G + S), where G is grant keys and S is `allowedSourceRefIds` length.
 * Space Complexity: O(G + S).
 *
 * @param profilePolicy Baseline Profile plugin configuration and grants.
 * @param vaultPolicy Target Vault policy overrides (optional; defaults to empty overrides).
 * @param pluginId Target reverse-DNS plugin identifier.
 * @param options Optional `offlineMode` override flag.
 * @returns Strictly intersected `EffectivePluginPolicy` with escalation clamp audit trail.
 */
export function resolveEffectivePluginPolicy(
  profilePolicy: ProfilePluginPolicyConfig,
  vaultPolicy: VaultPluginPolicyConfig | undefined,
  pluginId: string,
  options?: { readonly offlineMode?: boolean },
): EffectivePluginPolicy {
  const vaultId = vaultPolicy?.vaultId ?? "__none__";
  const profileEntry = getSafeRecordEntry(profilePolicy.plugins, pluginId);
  const vaultOverride: VaultPluginOverride | undefined = getSafeRecordEntry(
    vaultPolicy?.overrides,
    pluginId,
  );
  const clampedVaultOverrides: string[] = [];

  const profileEnabled =
    profilePolicy.globalPluginsEnabled && (profileEntry?.enabled ?? false);
  if (
    (!profilePolicy.globalPluginsEnabled || profileEntry?.enabled !== true) &&
    vaultOverride?.enabled === true
  ) {
    clampedVaultOverrides.push("enabled");
  }
  const vaultEnabled = vaultOverride?.enabled ?? true;
  const effectiveEnabled = profileEnabled && vaultEnabled;

  // Intersect capability grants strictly: min(profileGrant, vaultGrant).
  const profileGrants = profileEntry?.grants ?? {};
  const vaultGrants = vaultOverride?.grants ?? {};
  const allCapKeys = new Set<string>();

  for (const key of Object.keys(profileGrants)) {
    if (!FORBIDDEN_KEYS.has(key)) {
      allCapKeys.add(key);
    }
  }
  for (const key of Object.keys(vaultGrants)) {
    if (!FORBIDDEN_KEYS.has(key)) {
      allCapKeys.add(key);
    }
  }

  const effectiveGrants: Record<string, CapabilityGrantMode> = {};
  for (const cap of allCapKeys) {
    const profileGrant: CapabilityGrantMode =
      getSafeRecordEntry(profileGrants, cap) ?? "deny";
    const vaultGrant = getSafeRecordEntry(vaultGrants, cap);
    if (vaultGrant === undefined) {
      effectiveGrants[cap] = profileGrant;
      continue;
    }
    if (GRANT_RANK[vaultGrant] > GRANT_RANK[profileGrant]) {
      clampedVaultOverrides.push(`grant:${cap}`);
      effectiveGrants[cap] = profileGrant;
      continue;
    }
    effectiveGrants[cap] = vaultGrant;
  }

  // Intersect allowedSourceRefIds strictly: Profile ∩ Vault.
  let allowedSourceRefIds: readonly string[] | undefined;
  const profileSources =
    profileEntry?.allowedSourceRefIds !== undefined
      ? dedupeStrings(profileEntry.allowedSourceRefIds)
      : undefined;
  const vaultSources =
    vaultOverride?.allowedSourceRefIds !== undefined
      ? dedupeStrings(vaultOverride.allowedSourceRefIds)
      : undefined;

  if (profileSources !== undefined && vaultSources !== undefined) {
    const profileSet = new Set(profileSources);
    const intersected: string[] = [];
    for (const sourceId of vaultSources) {
      if (profileSet.has(sourceId)) {
        intersected.push(sourceId);
      } else {
        clampedVaultOverrides.push(`allowedSourceRefIds:${sourceId}`);
      }
    }
    allowedSourceRefIds = intersected;
  } else if (profileSources !== undefined) {
    allowedSourceRefIds = profileSources;
  } else if (vaultSources !== undefined) {
    allowedSourceRefIds = vaultSources;
  }

  const offlineMode =
    profilePolicy.airGapped === true || options?.offlineMode === true;

  return {
    pluginId,
    profileId: profilePolicy.profileId,
    vaultId,
    enabled: effectiveEnabled,
    profileEnabled,
    vaultEnabled,
    grants: effectiveGrants,
    ...(profileEntry?.allowedVaultIds !== undefined
      ? { allowedVaultIds: dedupeStrings(profileEntry.allowedVaultIds) }
      : {}),
    ...(allowedSourceRefIds !== undefined ? { allowedSourceRefIds } : {}),
    offlineMode,
    clampedVaultOverrides,
  };
}

/**
 * Inspects a plugin manifest against previously consented capabilities and
 * Profile grants to detect initial consent requirements or capability
 * escalation on plugin upgrade / manifest reload.
 *
 * Time Complexity: O(C), where C is `manifest.capabilities.length`.
 * Space Complexity: O(C).
 *
 * @param manifest Current plugin manifest to evaluate.
 * @param profileEntry Profile configuration and consent record for this plugin.
 * @param baselineApprovedCapabilities Optional runtime-tracked baseline capabilities from prior activation.
 * @returns Structured `CapabilityEscalationReport` indicating whether activation must pause.
 */
export function detectCapabilityEscalation(
  manifest: PluginHostManifest,
  profileEntry: ProfilePluginEntry | undefined,
  baselineApprovedCapabilities?: readonly string[],
): CapabilityEscalationReport {
  const requestedCapabilities = dedupeStrings(manifest.capabilities);
  const recordedApproved =
    profileEntry?.consent?.approvedCapabilities ?? baselineApprovedCapabilities;
  const hasConsentBaseline = recordedApproved !== undefined;
  const previouslyApprovedCapabilities = hasConsentBaseline
    ? dedupeStrings(recordedApproved)
    : [];
  const approvedSet = new Set(previouslyApprovedCapabilities);
  const grants = profileEntry?.grants ?? {};

  const newCapabilities: string[] = [];
  for (const cap of requestedCapabilities) {
    const grant = getSafeRecordEntry(grants, cap);
    if (grant === "deny") {
      // Explicit denials are enforced directly as CAPABILITY_DENIED at Layer 4.
      continue;
    }
    if (hasConsentBaseline) {
      // Any capability added after prior approval is an escalation even if
      // grants happened to exist, and any capability downgraded to "prompt"
      // also requires renewed consent.
      if (!approvedSet.has(cap) || grant === "prompt") {
        newCapabilities.push(cap);
      }
    } else if (grant !== "allow") {
      newCapabilities.push(cap);
    }
  }

  const detected = newCapabilities.length > 0;
  const reason = !detected
    ? null
    : hasConsentBaseline
      ? "capability-escalation"
      : "initial-consent";
  const newSet = new Set(newCapabilities);

  const plainLanguageSummary: CapabilityConsentSummaryItem[] =
    requestedCapabilities.map((cap) => ({
      capability: cap,
      description: describeCapabilityPlainLanguage(cap, manifest.networkAllow),
      isNew: newSet.has(cap),
    }));

  return {
    detected,
    reason,
    newCapabilities,
    previouslyApprovedCapabilities,
    requestedCapabilities,
    plainLanguageSummary,
  };
}

/**
 * Checks whether a `SourceRef` identifier is permitted by an effective policy.
 *
 * Time Complexity: O(S), where S is `allowedSourceRefIds.length`.
 * Space Complexity: O(1).
 *
 * @param policy Resolved effective plugin policy.
 * @param sourceRefId Target Vault `SourceRef` identifier.
 * @returns `true` if enabled and within `allowedSourceRefIds` (or unconfined).
 */
export function isSourceRefAllowedForPlugin(
  policy: EffectivePluginPolicy,
  sourceRefId: string,
): boolean {
  if (!policy.enabled) {
    return false;
  }
  if (policy.allowedSourceRefIds === undefined) {
    return true;
  }
  return policy.allowedSourceRefIds.includes(sourceRefId);
}

/**
 * Enforces `SourceRef` confinement, Profile+Vault capability grant posture,
 * and `SourceRef` read-only protection before a plugin reads or writes files.
 *
 * Time Complexity: O(S), where S is `allowedSourceRefIds.length`.
 * Space Complexity: O(1).
 *
 * @param policy Resolved effective plugin policy.
 * @param sourceRefId Target Vault `SourceRef` identifier.
 * @param accessKind Requested filesystem operation (`"read"` or `"write"`).
 * @param vaultPolicy Optional Vault policy containing `availableSourceRefIds` and `sourceRefAccess`.
 * @throws {PluginHostError} With `CAPABILITY_DENIED` or `CAPABILITY_APPROVAL_REQUIRED` when blocked.
 */
export function assertPluginSourceRefAccess(
  policy: EffectivePluginPolicy,
  sourceRefId: string,
  accessKind: "read" | "write",
  vaultPolicy?: VaultPluginPolicyConfig,
): void {
  if (!policy.enabled) {
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `Plugin "${policy.pluginId}" is disabled in Vault "${policy.vaultId}".`,
      {
        blockingLayer: "vaultScopeAllowed",
        reasonCode: "PLUGIN_DISABLED",
      },
    );
  }

  const requiredCapability =
    accessKind === "write" ? "vault:write" : "vault:read";
  const grant = getSafeRecordEntry(policy.grants, requiredCapability) ?? "deny";
  if (grant === "deny") {
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `Plugin "${policy.pluginId}" lacks "${requiredCapability}" grant for SourceRef "${sourceRefId}".`,
      {
        blockingLayer: "profileGrantMode",
        reasonCode: "PROFILE_CAPABILITY_DENIED",
      },
    );
  }
  if (grant === "prompt") {
    throw new PluginHostError(
      "CAPABILITY_APPROVAL_REQUIRED",
      `Plugin "${policy.pluginId}" requires approval for "${requiredCapability}".`,
      {
        blockingLayer: "profileGrantMode",
        reasonCode: "PROFILE_APPROVAL_REQUIRED",
      },
    );
  }

  if (
    vaultPolicy?.availableSourceRefIds !== undefined &&
    !vaultPolicy.availableSourceRefIds.includes(sourceRefId)
  ) {
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `SourceRef "${sourceRefId}" does not exist in Vault "${policy.vaultId}".`,
      {
        blockingLayer: "vaultScopeAllowed",
        reasonCode: "SOURCE_REF_NOT_FOUND",
      },
    );
  }

  if (!isSourceRefAllowedForPlugin(policy, sourceRefId)) {
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `Plugin "${policy.pluginId}" is confined and cannot access SourceRef "${sourceRefId}".`,
      {
        blockingLayer: "vaultScopeAllowed",
        reasonCode: "SOURCE_REF_FORBIDDEN",
      },
    );
  }

  const sourceAccess = getSafeRecordEntry(
    vaultPolicy?.sourceRefAccess,
    sourceRefId,
  );
  if (accessKind === "write" && sourceAccess === "read-only") {
    throw new PluginHostError(
      "CAPABILITY_DENIED",
      `SourceRef "${sourceRefId}" is read-only; write access denied for plugin "${policy.pluginId}".`,
      {
        blockingLayer: "vaultScopeAllowed",
        reasonCode: "SOURCE_REF_READ_ONLY",
      },
    );
  }
}
