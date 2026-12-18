import {
  createAgentSessionRunner as createCoreAgentSessionRunner,
  redactAgentRunnerStreamEvent,
  type ActiveVaultDescriptor,
  type AgentCapabilityPolicy,
  type AgentExternalFetchExecutor,
  type AgentProcessSpawnExecutor,
  type AgentRunnerEventSink,
  type AgentSessionRunner,
  type AgentSessionRunnerOptions as CoreAgentSessionRunnerOptions,
} from "@kveria/agent";
import { IPC_CHANNELS } from "./ipc-channels.ts";
import { IpcProtocolError } from "./ipc-protocol.ts";
import type { PtySessionManager } from "./pty/types.ts";
import type { XdgPersistenceStore } from "@kveria/host-services";

export {
  redactAgentRunnerStreamEvent,
  type ActiveVaultDescriptor,
  type AgentCapabilityPolicy,
  type AgentExternalFetchExecutor,
  type AgentProcessSpawnExecutor,
  type AgentRunnerEventSink,
  type AgentSessionRunner,
};

/** Configuration options accepted by Electron Main's `createAgentSessionRunner`. */
export interface AgentSessionRunnerOptions extends Omit<
  CoreAgentSessionRunnerOptions,
  "store" | "ptyManager" | "createError" | "operationChannels"
> {
  readonly store?: XdgPersistenceStore;
  readonly ptyManager?: PtySessionManager;
}

/**
 * Instantiates the resident Electron Main-Process Core Session Runner backed by
 * `@kveria/agent`'s shared `createAgentSessionRunner`, wiring Electron IPC error
 * codes and channel identifiers without duplicating session runner logic.
 *
 * @param options Environment, Vault resolver, capability policy, and transport overrides.
 * @returns Stateful `AgentSessionRunner` controller.
 */
export function createAgentSessionRunner(
  options: AgentSessionRunnerOptions = {},
): AgentSessionRunner {
  return createCoreAgentSessionRunner({
    ...options,
    createError: (code, message, channel) =>
      new IpcProtocolError(code, message, channel),
    operationChannels: {
      agentStartRun: IPC_CHANNELS.agentStartRun,
      agentResolveApproval: IPC_CHANNELS.agentResolveApproval,
      agentListSessions: IPC_CHANNELS.agentListSessions,
      agentGetSessionHistory: IPC_CHANNELS.agentGetSessionHistory,
      contextInspectSession: IPC_CHANNELS.contextInspectSession,
      contextInspectSnapshot: IPC_CHANNELS.contextInspectSnapshot,
      contextRollbackRevision: IPC_CHANNELS.contextRollbackRevision,
    },
  });
}
