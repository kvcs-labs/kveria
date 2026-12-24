import { createHash } from "node:crypto";

/** Enumerates the 6 sequential gates of the Kveria capability permission lattice. */
export type LatticeLayerName =
  | "manifestDeclared"
  | "manifestHashVerified"
  | "globalSwitchEnabled"
  | "profileGrantMode"
  | "vaultScopeAllowed"
  | "runtimeSandboxPassed";

/** Profile-level capability grant posture for a plugin capability. */
export type CapabilityGrantMode = "allow" | "prompt" | "deny";

/** Final enforcement verdict returned by the capability lattice evaluator. */
export type CapabilityVerdict = "allow" | "prompt" | "deny";

/** Canonical capability check request spanning manifest, profile, and vault scope. */
export interface CapabilityAccessRequest {
  readonly pluginId: string;
  readonly capability: string;
  readonly manifestCapabilities: readonly string[];
  readonly expectedManifestSha256: string;
  readonly actualManifestSha256: string;
  readonly globalPluginsEnabled: boolean;
  readonly profileGrantMode: CapabilityGrantMode;
  readonly allowedVaultIds?: readonly string[];
  readonly activeVaultId?: string;
  readonly runtimeSandboxPassed: boolean;
}

/** Structured decision returned by `evaluateCapabilityAccess`. */
export interface CapabilityAccessDecision {
  readonly verdict: CapabilityVerdict;
  readonly blockingLayer?: LatticeLayerName;
  readonly reasonCode: string;
}

/**
 * Computes the deterministic SHA-256 hex digest of a plugin manifest payload.
 *
 * @param serializedManifest Canonical serialized manifest text.
 * @returns Lowercase 64-character hexadecimal SHA-256 digest.
 */
export function computeManifestSha256(serializedManifest: string): string {
  return createHash("sha256").update(serializedManifest, "utf8").digest("hex");
}

/**
 * Evaluates all 6 security layers inspired by the Bitty capability lattice.
 * Never logs raw source text or credentials; returns structured audit codes only.
 *
 * Time Complexity: O(C), where C is `manifestCapabilities.length` (typically <= 16).
 * Space Complexity: O(1).
 *
 * @param request Capability access request descriptor.
 * @returns Deterministic `allow`, `prompt`, or `deny` verdict and blocking layer.
 */
export function evaluateCapabilityAccess(
  request: CapabilityAccessRequest,
): CapabilityAccessDecision {
  // Layer 1: Plugin manifest must explicitly declare the requested capability.
  if (!request.manifestCapabilities.includes(request.capability)) {
    return {
      verdict: "deny",
      blockingLayer: "manifestDeclared",
      reasonCode: "CAPABILITY_NOT_DECLARED",
    };
  }

  // Layer 2: Manifest SHA-256 pin must match the expected registry/lock digest.
  const expectedHash = request.expectedManifestSha256.trim().toLowerCase();
  const actualHash = request.actualManifestSha256.trim().toLowerCase();
  if (expectedHash.length !== 64 || expectedHash !== actualHash) {
    return {
      verdict: "deny",
      blockingLayer: "manifestHashVerified",
      reasonCode: "MANIFEST_HASH_MISMATCH",
    };
  }

  // Layer 3: Global plugin execution kill-switch.
  if (!request.globalPluginsEnabled) {
    return {
      verdict: "deny",
      blockingLayer: "globalSwitchEnabled",
      reasonCode: "GLOBAL_PLUGINS_DISABLED",
    };
  }

  // Layer 4: User profile grant posture (`allow` / `prompt` / `deny`).
  // Fail closed: only the documented `allow` value proceeds, `prompt` asks the
  // user, and `deny`, unknown, missing, or malformed values are denied.
  if (request.profileGrantMode === "prompt") {
    return {
      verdict: "prompt",
      blockingLayer: "profileGrantMode",
      reasonCode: "PROFILE_APPROVAL_REQUIRED",
    };
  }
  if (request.profileGrantMode !== "allow") {
    return {
      verdict: "deny",
      blockingLayer: "profileGrantMode",
      reasonCode: "PROFILE_CAPABILITY_DENIED",
    };
  }

  // Layer 5: Vault scope confinement when vault ACLs are present.
  if (
    request.allowedVaultIds !== undefined &&
    (request.activeVaultId === undefined ||
      !request.allowedVaultIds.includes(request.activeVaultId))
  ) {
    return {
      verdict: "deny",
      blockingLayer: "vaultScopeAllowed",
      reasonCode: "VAULT_SCOPE_FORBIDDEN",
    };
  }

  // Layer 6: Active worker/sandbox boundary verification.
  if (!request.runtimeSandboxPassed) {
    return {
      verdict: "deny",
      blockingLayer: "runtimeSandboxPassed",
      reasonCode: "SANDBOX_CHECK_FAILED",
    };
  }

  return {
    verdict: "allow",
    reasonCode: "CAPABILITY_GRANTED",
  };
}
