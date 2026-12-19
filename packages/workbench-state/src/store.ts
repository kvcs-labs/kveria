import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { createInitialWorkbenchState } from "./initial-state.ts";
import { createWorkbenchContext } from "./runtime/context.ts";
import { createHydrateSlice } from "./slices/hydrate.ts";
import { createProfileWorkspaceSlice } from "./slices/profile-workspace.ts";
import { createOnboardingSlice } from "./slices/onboarding.ts";
import { createNotesSlice } from "./slices/notes.ts";
import { createCanvasSlice } from "./slices/canvas.ts";
import { createWorkflowSlice } from "./slices/workflow.ts";
import { createVaultSlice } from "./slices/vault.ts";
import { createUiSlice } from "./slices/ui.ts";
import { createQuerySlice } from "./slices/query.ts";
import { createTerminalSlice } from "./slices/terminal.ts";
import { createReaderSlice } from "./slices/reader.ts";
import { createExplorerSlice } from "./slices/explorer.ts";
import { createProfileSlice } from "./slices/profile.ts";
import { createEvidenceSlice } from "./slices/evidence.ts";
import { createRecoverySlice } from "./slices/recovery.ts";
import { createSettingsSlice } from "./slices/settings.ts";
import { createPluginsSlice } from "./slices/plugins.ts";
import { createAgentSessionsSlice } from "./slices/agent-sessions.ts";
import { createAgentRuntimeSlice } from "./slices/agent-runtime.ts";
import type { WorkbenchState, WorkbenchStoreOptions } from "./store-types.ts";
import type { WorkbenchHost } from "./types.ts";

/**
 * Creates an isolated portable Zustand workbench store. Host globals are never
 * read directly; callers inject optional bridge or persistence behavior through
 * `WorkbenchHost`.
 *
 * @param initial Initial store overrides useful for testing or session restore.
 * @param host Injectable host boundary for bridge and persistence side effects.
 * @returns Zustand vanilla `StoreApi<WorkbenchState>` instance.
 */
export function createWorkbenchStore(
  initial: WorkbenchStoreOptions = {},
  host: WorkbenchHost = {},
): StoreApi<WorkbenchState> {
  const ctx = createWorkbenchContext(initial, host);
  return createStore<WorkbenchState>((setFn, getFn) => {
    ctx.bindStore(setFn, getFn);
    return {
      ...createInitialWorkbenchState(ctx),
      ...createHydrateSlice(ctx),
      ...createProfileWorkspaceSlice(ctx),
      ...createOnboardingSlice(ctx),
      ...createNotesSlice(ctx),
      ...createCanvasSlice(ctx),
      ...createWorkflowSlice(ctx),
      ...createVaultSlice(ctx),
      ...createUiSlice(ctx),
      ...createQuerySlice(ctx),
      ...createTerminalSlice(ctx),
      ...createReaderSlice(ctx),
      ...createExplorerSlice(ctx),
      ...createProfileSlice(ctx),
      ...createEvidenceSlice(ctx),
      ...createRecoverySlice(ctx),
      ...createSettingsSlice(ctx),
      ...createPluginsSlice(ctx),
      ...createAgentSessionsSlice(ctx),
      ...createAgentRuntimeSlice(ctx),
    };
  });
}

/**
 * React hook selecting slices from a `StoreApi<WorkbenchState>`.
 *
 * @param store Zustand vanilla store instance.
 * @param selector Pure state selector.
 * @returns Selected state slice.
 */
export function useWorkbenchSlice<T>(
  store: StoreApi<WorkbenchState>,
  selector: (state: WorkbenchState) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
