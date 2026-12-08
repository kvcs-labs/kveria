import type { StoreApi } from "zustand/vanilla";
import { OnboardingWizard } from "./onboarding.tsx";
import {
  useWorkbenchSlice,
  workbenchStore,
  type WorkbenchState,
} from "./store.ts";
import { WorkbenchShell } from "./workbench.tsx";

/** Props accepted by `KveriaApp`. */
export interface KveriaAppProps {
  readonly store?: StoreApi<WorkbenchState>;
}

/**
 * Top-level Kveria desktop application component switching cleanly between
 * zero-config first-launch onboarding and the main workbench shell.
 *
 * @param props Optional Zustand store override for SSR tests.
 * @returns Rendered React 19 UI tree.
 */
export function KveriaApp({ store = workbenchStore }: KveriaAppProps = {}) {
  const state = useWorkbenchSlice(store, (s) => s);
  if (state.isFirstLaunch) {
    return <OnboardingWizard props={{ state }} />;
  }
  return <WorkbenchShell state={state} />;
}
