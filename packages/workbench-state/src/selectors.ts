import type {
  AgentChatSessionState,
  AgentSessionSummaryItem,
} from "./types.ts";
import type { NoteBufferEntry, WorkbenchState } from "./store-types.ts";
import {
  resolveCanvasSurfaceConfig,
  resolveGraphCanvasConfig,
  type CanvasSurfaceConfig,
  type CanvasSurfaceConfigPatch,
  type GraphCanvasConfigPatch,
  type GraphPluginDefaults,
  type ResolvedGraphCanvasConfig,
  type VaultManifest,
} from "@kveria/core";

/**
 * Selects the active Vault manifest when a Vault is open.
 *
 * @param state Workbench state snapshot.
 * @returns Active vault manifest or `null`.
 */
export function selectActiveVault(state: WorkbenchState): VaultManifest | null {
  return state.activeVault;
}

/**
 * Selects the editor buffer for a note path when present.
 *
 * @param state Workbench state snapshot.
 * @param notePath Target note path.
 * @returns Buffered note state or `undefined`.
 */
export function selectNoteBuffer(
  state: WorkbenchState,
  notePath: string,
): NoteBufferEntry | undefined {
  return state.noteBuffersByPath[notePath];
}

/**
 * Selects the active agent chat session state snapshot.
 *
 * @param state Workbench state snapshot.
 * @returns Active agent chat session state.
 */
export function selectActiveAgentSession(
  state: WorkbenchState,
): AgentChatSessionState {
  return state.agentSessionStatesById[state.activeAgentSessionId]!;
}

/**
 * Selects the summary entry matching a session id.
 *
 * @param state Workbench state snapshot.
 * @param sessionId Agent session identifier.
 * @returns Session summary or `undefined`.
 */
export function selectAgentSessionSummary(
  state: WorkbenchState,
  sessionId: string,
): AgentSessionSummaryItem | undefined {
  return state.agentSessions.find((item) => item.id === sessionId);
}

/**
 * Returns whether any note buffer currently has unsaved changes.
 *
 * @param state Workbench state snapshot.
 * @returns `true` when at least one buffered note is dirty.
 */
export function selectHasDirtyNotes(state: WorkbenchState): boolean {
  return Object.values(state.noteBuffersByPath).some((entry) => entry.dirty);
}

/**
 * Selects the sparse global Graph configuration patch stored in the profile.
 *
 * @param state Workbench state snapshot.
 * @returns Sparse Graph configuration patch.
 */
export function selectGraphConfigPatch(
  state: WorkbenchState,
): GraphCanvasConfigPatch {
  return state.appearance.graph ?? {};
}

/**
 * Selects the sparse global Canvas/Ink configuration patch stored in the profile.
 *
 * @param state Workbench state snapshot.
 * @returns Sparse Canvas/Ink configuration patch.
 */
export function selectCanvasConfigPatch(
  state: WorkbenchState,
): CanvasSurfaceConfigPatch {
  return state.appearance.canvas ?? {};
}

/**
 * Resolves the effective Graph configuration from the stored user patch and
 * optional plugin-contributed defaults.
 *
 * @param state Workbench state snapshot.
 * @param pluginDefaults Optional ordered plugin defaults.
 * @returns Resolved Graph configuration.
 */
export function selectResolvedGraphConfig(
  state: WorkbenchState,
  pluginDefaults: readonly GraphPluginDefaults[] = [],
): ResolvedGraphCanvasConfig {
  return resolveGraphCanvasConfig({
    user: state.appearance.graph,
    pluginDefaults,
  });
}

/**
 * Resolves the effective Canvas/Ink configuration from the stored user patch.
 *
 * @param state Workbench state snapshot.
 * @returns Resolved Canvas/Ink configuration.
 */
export function selectResolvedCanvasConfig(
  state: WorkbenchState,
): CanvasSurfaceConfig {
  return resolveCanvasSurfaceConfig({ user: state.appearance.canvas });
}
