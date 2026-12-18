import type {
  AgentChatSessionState,
  AgentSessionSummaryItem,
} from "./types.ts";
import type { NoteBufferEntry, WorkbenchState } from "./store-types.ts";
import type { VaultManifest } from "@kveria/core";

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
