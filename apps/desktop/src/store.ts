import type { StoreApi } from "zustand/vanilla";
import {
  createWorkbenchStore as createPortableWorkbenchStore,
  type KveriaBridge,
  type WorkbenchHost,
  type WorkbenchState,
  type WorkbenchStoreOptions,
} from "@kveria/workbench-state";
import { getKveriaBridge } from "./workbench/types.ts";

export {
  DEFAULT_WORKBENCH_DOCUMENT,
  useWorkbenchSlice,
  type CommandPaletteMode,
  type KveriaBridge,
  type KveriaRendererBridge,
  type NoteBufferEntry,
  type NoteConflictState,
  type OnboardingStep,
  type PendingJumpLocation,
  type WorkbenchState,
  type WorkbenchStoreOptions,
  type WorkbenchTabId,
} from "@kveria/workbench-state";

/**
 * Wires the desktop browser/Electron host side effects into the portable
 * workbench store: dynamic `window.kveria` bridge lookup and clipboard writes.
 *
 * @param overrides Optional test or caller host overrides.
 * @returns Desktop-bound host interface.
 */
function createDesktopWorkbenchHost(
  overrides: WorkbenchHost = {},
): WorkbenchHost {
  return {
    getBridge:
      overrides.getBridge ??
      ((): KveriaBridge | undefined => getKveriaBridge()),
    ...(overrides.persistProfilePatch !== undefined
      ? { persistProfilePatch: overrides.persistProfilePatch }
      : {}),
    writeClipboardText:
      overrides.writeClipboardText ??
      ((text: string): Promise<void> | undefined => {
        if (
          typeof navigator !== "undefined" &&
          navigator.clipboard !== undefined &&
          typeof navigator.clipboard.writeText === "function"
        ) {
          return navigator.clipboard.writeText(text);
        }
        return undefined;
      }),
  };
}

/**
 * Creates an isolated desktop Zustand store with the Electron preload bridge
 * and browser clipboard wired through the portable host interface.
 *
 * @param initial Initial store overrides useful for tests or session restore.
 * @param host Optional host boundary overrides for tests.
 * @returns Zustand vanilla `StoreApi<WorkbenchState>` instance.
 */
export function createWorkbenchStore(
  initial: WorkbenchStoreOptions = {},
  host: WorkbenchHost = {},
): StoreApi<WorkbenchState> {
  return createPortableWorkbenchStore(
    initial,
    createDesktopWorkbenchHost(host),
  );
}

/** Shared singleton store used by the browser/Electron renderer entry point. */
export const workbenchStore = createWorkbenchStore();
