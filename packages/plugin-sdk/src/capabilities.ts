/** Canonical plugin capability identifiers governed by the 6-layer lattice. */
export type CapabilityName =
  | "vault:read"
  | "vault:write"
  | "llm:complete"
  | "llm:embed"
  | "network:outbound"
  | "pty:spawn"
  | "ui:panel"
  | "ui:theme"
  | "process:spawn";

/** Ordered list of all canonical capability names recognized by `@kveria/plugin-sdk`. */
export const ALL_CAPABILITY_NAMES: readonly CapabilityName[] = [
  "vault:read",
  "vault:write",
  "llm:complete",
  "llm:embed",
  "network:outbound",
  "pty:spawn",
  "ui:panel",
  "ui:theme",
  "process:spawn",
];

/** Compact bitwise capability flags for fast runtime capability mask checks. */
export const PluginCapabilityFlags = {
  NONE: 0,
  VAULT_READ: 1 << 0,
  VAULT_WRITE: 1 << 1,
  LLM_COMPLETE: 1 << 2,
  LLM_EMBED: 1 << 3,
  NETWORK_OUTBOUND: 1 << 4,
  PTY_SPAWN: 1 << 5,
  UI_PANEL: 1 << 6,
  UI_THEME: 1 << 7,
  PROCESS_SPAWN: 1 << 8,
} as const;

const CAPABILITY_FLAG_MAP: Readonly<Record<CapabilityName, number>> = {
  "vault:read": PluginCapabilityFlags.VAULT_READ,
  "vault:write": PluginCapabilityFlags.VAULT_WRITE,
  "llm:complete": PluginCapabilityFlags.LLM_COMPLETE,
  "llm:embed": PluginCapabilityFlags.LLM_EMBED,
  "network:outbound": PluginCapabilityFlags.NETWORK_OUTBOUND,
  "pty:spawn": PluginCapabilityFlags.PTY_SPAWN,
  "ui:panel": PluginCapabilityFlags.UI_PANEL,
  "ui:theme": PluginCapabilityFlags.UI_THEME,
  "process:spawn": PluginCapabilityFlags.PROCESS_SPAWN,
};

/**
 * Converts a list of symbolic `CapabilityName` permissions into a compact bitmask.
 *
 * @param capabilities Declared manifest capability names.
 * @returns Integer bitmask representing all requested capabilities.
 */
export function capabilitiesToBitmask(
  capabilities: readonly CapabilityName[],
): number {
  let mask = PluginCapabilityFlags.NONE;
  for (const cap of capabilities) {
    mask |= CAPABILITY_FLAG_MAP[cap] ?? PluginCapabilityFlags.NONE;
  }
  return mask;
}

/**
 * Tests whether a granted capability bitmask includes the required flag.
 *
 * @param mask Granted capability bitmask.
 * @param flag Single bit flag from `PluginCapabilityFlags`.
 * @returns `true` if all bits in `flag` are present in `mask`.
 */
export function hasCapabilityFlag(mask: number, flag: number): boolean {
  return (mask & flag) === flag;
}
