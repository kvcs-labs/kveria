import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  detectKeybindingConflicts,
  normalizeProfileConfig,
  resolveKeybindings,
} from "@kveria/core";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type OnboardingSlice = Pick<
  WorkbenchState,
  | "updateKeymapOverrides"
  | "setHardwareAcceleration"
  | "setOnboardingStep"
  | "setOnboardingSelectedVaultDir"
  | "browseOnboardingVaultFolder"
  | "completeOnboarding"
>;

/**
 * Manages first-launch onboarding completion, keymap overrides, and hardware acceleration settings.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createOnboardingSlice(
  ctx: WorkbenchSliceContext,
): OnboardingSlice {
  const {
    clearedGraphState,
    createInitialVaultData,
    get,
    getBridge,
    initial,
    refreshGraphIfNeeded,
    set,
    syncVaultTreeFromBridge,
  } = ctx;
  return {
    updateKeymapOverrides: async (overrides) => {
      const state = get();
      const resolved = resolveKeybindings(overrides);
      const conflicts = detectKeybindingConflicts(resolved);
      set({
        keymapOverrides: overrides,
        ...(state.profile !== null
          ? { profile: { ...state.profile, keymapOverrides: overrides } }
          : {}),
      });
      if (conflicts.length > 0) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.updateProfile !== undefined && state.profile !== null) {
        try {
          await bridge.updateProfile({ keymapOverrides: overrides });
        } catch {
          return false;
        }
      }
      return true;
    },

    setHardwareAcceleration: async (enabled) => {
      const state = get();
      set({
        hardwareAcceleration: enabled,
        hardwareAccelerationRestartRequired: true,
        ...(state.profile !== null
          ? { profile: { ...state.profile, hardwareAcceleration: enabled } }
          : {}),
      });
      const bridge = getBridge();
      if (bridge?.updateProfile !== undefined && state.profile !== null) {
        try {
          await bridge.updateProfile({ hardwareAcceleration: enabled });
        } catch {
          // Preserve local toggle state cleanly.
        }
      }
    },

    setOnboardingStep: (step) => {
      set({ onboardingStep: step });
    },

    setOnboardingSelectedVaultDir: (dir) => {
      set({ onboardingSelectedVaultDir: dir });
    },

    browseOnboardingVaultFolder: async () => {
      const bridge = getBridge();
      if (bridge?.openDialogPath === undefined) {
        return null;
      }
      try {
        const picked = await bridge.openDialogPath({ mode: "open-folder" });
        if (picked.canceled || picked.filePaths.length === 0) {
          return null;
        }
        const chosen = picked.filePaths[0] ?? null;
        if (chosen !== null) {
          set({ onboardingSelectedVaultDir: chosen });
        }
        return chosen;
      } catch {
        return null;
      }
    },

    completeOnboarding: ({ createQuickstart, vaultRootUri }) => {
      const state = get();
      const profile = createDefaultProfile({
        locale: state.locale,
        theme: state.theme,
        avatar: state.avatar,
      });
      const chosenRoot =
        vaultRootUri ??
        state.onboardingSelectedVaultDir ??
        "$KVERIA_VAULT_PATH/quickstart";
      const activeVault = createQuickstart
        ? createQuickstartVaultManifest("Quickstart Vault", chosenRoot)
        : null;
      const seeded = createQuickstart
        ? createInitialVaultData(chosenRoot, state.activeDocumentText)
        : null;
      set({
        isFirstLaunch: false,
        onboardingStep: "finish",
        profile,
        activeVault,
        ...(seeded !== null
          ? {
              explorerSources:
                initial.explorerSources ?? seeded.explorerSources,
              evidenceCards: initial.evidenceCards ?? seeded.evidenceCards,
              groundedCardCount:
                initial.groundedCardCount ?? seeded.groundedCardCount,
            }
          : {}),
      });

      const bridge = getBridge();
      if (bridge?.completeOnboarding !== undefined) {
        const customRoot =
          vaultRootUri ?? state.onboardingSelectedVaultDir ?? undefined;
        void bridge
          .completeOnboarding({
            locale: state.locale,
            theme: state.theme,
            createQuickstart,
            avatar: state.avatar,
            ...(customRoot !== undefined ? { vaultRootUri: customRoot } : {}),
          })
          .then(async (result) => {
            const normalized = normalizeProfileConfig(result.profile);
            set({
              profile: normalized,
              profileDir: `${result.paths.profilesDir}/${normalized.id}`,
              ...(result.quickstartVault !== null
                ? {
                    activeVault: result.quickstartVault,
                    ...clearedGraphState(),
                  }
                : {}),
            });
            if (result.quickstartVault !== null) {
              await syncVaultTreeFromBridge(bridge, result.quickstartVault.id);
              if (get().activeTabId === "graph") {
                refreshGraphIfNeeded(false);
              }
            }
            if (
              bridge.listPlugins !== undefined ||
              bridge.getActivePluginContributions !== undefined
            ) {
              await get().refreshPluginsFromBridge();
            }
          })
          .catch(() => undefined);
      }
    },
  };
}
