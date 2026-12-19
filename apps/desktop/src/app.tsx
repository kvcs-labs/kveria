import { useEffect } from "react";
import type { StoreApi } from "zustand/vanilla";
import { parseFloatingWindowQuery } from "./layout/index.ts";
import { OnboardingWizard } from "./onboarding.tsx";
import {
  useWorkbenchSlice,
  workbenchStore,
  type WorkbenchState,
} from "./store.ts";
import { applyProfileAppearanceToDocument } from "./theme-applier.ts";
import { FloatingWindowShell, WorkbenchShell } from "./workbench.tsx";

/** Props accepted by `KveriaApp`. */
export interface KveriaAppProps {
  readonly store?: StoreApi<WorkbenchState>;
  readonly locationSearch?: string;
}

/**
 * Top-level Kveria desktop application component switching cleanly between
 * detached floating panel windows (`?floating=1&panel=...`), zero-config
 * first-launch onboarding, and the main workbench shell, hydrating saved
 * profile/vault state from the Electron bridge on mount and applying Material
 * Design 3 appearance CSS custom properties CSP-safely.
 *
 * @param props Optional Zustand store and query-string overrides for SSR tests.
 * @returns Rendered React 19 UI tree.
 */
export function KveriaApp({
  store = workbenchStore,
  locationSearch,
}: KveriaAppProps = {}) {
  const state = useWorkbenchSlice(store, (s) => s);

  const effectiveSearch =
    locationSearch ??
    (typeof window !== "undefined" ? (window.location?.search ?? "") : "");
  const floatingParams = parseFloatingWindowQuery(effectiveSearch);

  useEffect(() => {
    const stateApi = store.getState();
    if (floatingParams?.panel === "canvas") {
      void stateApi
        .hydrateFromBridge(undefined, floatingParams.agentSessionId)
        .then(() => {
          if (floatingParams.notePath !== undefined) {
            return store.getState().openCanvasFile(floatingParams.notePath);
          }
          return undefined;
        });
      return;
    }
    if (floatingParams?.panel === "workflow") {
      void stateApi
        .hydrateFromBridge(undefined, floatingParams.agentSessionId)
        .then(() => {
          if (floatingParams.notePath !== undefined) {
            return store.getState().openWorkflowFile(floatingParams.notePath);
          }
          return undefined;
        });
      return;
    }
    void stateApi.hydrateFromBridge(
      floatingParams?.notePath,
      floatingParams?.agentSessionId,
    );
  }, [
    store,
    floatingParams?.panel,
    floatingParams?.notePath,
    floatingParams?.agentSessionId,
  ]);

  useEffect(() => {
    // Preserve the pre-paint theme-init state until the persisted profile is
    // loaded so default initial store values never repaint or overwrite it.
    if (!state.hydrated) {
      return;
    }
    applyProfileAppearanceToDocument({
      theme: state.theme,
      appearance: state.appearance,
    });
  }, [state.hydrated, state.theme, state.appearance]);

  if (floatingParams !== null) {
    return <FloatingWindowShell state={state} params={floatingParams} />;
  }

  if (state.isFirstLaunch) {
    return <OnboardingWizard props={{ state }} />;
  }
  return <WorkbenchShell state={state} />;
}
