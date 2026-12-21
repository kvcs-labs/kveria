import { normalizeProfileConfig } from "@kveria/core";
import type { LlmProviderBinding } from "@kveria/core";
import {
  findAgentPresetForRuntime,
  resolveAgentProviderPresets,
} from "../helpers/agent-chat-helpers.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import { classifyProviderEndpointForUi } from "../helpers/provider-helpers.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type SettingsSlice = Pick<
  WorkbenchState,
  | "setSettingsOpen"
  | "setSettingsSection"
  | "updatePrivacyCostSettings"
  | "clearProviderFeedback"
  | "refreshCredentialRefs"
  | "refreshMcpStatus"
  | "saveProviderBinding"
  | "removeProviderBinding"
  | "selectActiveProvider"
  | "storeProviderCredential"
  | "deleteProviderCredential"
>;

/**
 * Manages settings dialog, privacy cost, credential refs, and provider binding actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createSettingsSlice(ctx: WorkbenchSliceContext): SettingsSlice {
  const {
    applyAgentProviderSelection,
    get,
    getBridge,
    persistProfilePatchSafely,
    set,
  } = ctx;
  return {
    setSettingsOpen: (open, section) => {
      set((prev) => ({
        settingsOpen: open,
        ...(section !== undefined ? { settingsSection: section } : {}),
        ...(open && section === undefined
          ? { settingsSection: prev.settingsSection }
          : {}),
      }));
      if (open) {
        void get().refreshCredentialRefs();
        void get().refreshMcpStatus();
      }
    },

    setSettingsSection: (section) => {
      set({ settingsSection: section });
    },

    updatePrivacyCostSettings: (patch) => {
      const state = get();
      set((prev) => ({
        privacyCostSettings: {
          ...prev.privacyCostSettings,
          ...patch,
        },
      }));
      if (patch.agentRuntime !== undefined) {
        const presets = resolveAgentProviderPresets(
          state.profile,
          state.activePluginContributions,
        );
        const resolvedId = state.activeAgentSessionId;
        const currentSession = state.agentSessionStatesById[resolvedId];
        const currentPreset = presets.find(
          (preset) =>
            preset.id ===
            (currentSession?.providerId ?? state.agentSelectedProviderId),
        );
        if (currentPreset?.runtime !== patch.agentRuntime) {
          const match = findAgentPresetForRuntime(presets, patch.agentRuntime);
          if (match !== undefined) {
            applyAgentProviderSelection(match, resolvedId);
          }
        }
      }
      if (patch.airGapped !== undefined && state.profile !== null) {
        persistProfilePatchSafely({ airGapped: patch.airGapped });
      }
    },

    clearProviderFeedback: () => {
      set({ providerNotice: null, providerError: null });
    },

    refreshCredentialRefs: async () => {
      const bridge = getBridge();
      if (bridge?.listCredentials === undefined) {
        return;
      }
      try {
        const profileId = get().profile?.id;
        const res = await bridge.listCredentials(
          profileId !== undefined ? { profileId } : undefined,
        );
        set({ credentialRefs: res.entries });
      } catch {
        set({ credentialRefs: [] });
      }
    },

    refreshMcpStatus: async () => {
      const bridge = getBridge();
      if (bridge?.getMcpStatus === undefined) {
        set({
          mcpStatus: null,
          mcpStatusLoading: false,
          mcpStatusError: null,
        });
        return;
      }
      set({ mcpStatusLoading: true, mcpStatusError: null });
      try {
        const status = await bridge.getMcpStatus();
        set({
          mcpStatus: status,
          mcpStatusLoading: false,
          mcpStatusError: null,
        });
      } catch (error: unknown) {
        set({
          mcpStatusLoading: false,
          mcpStatusError: sanitizeUserErrorMessage(error, get().locale),
        });
      }
    },

    saveProviderBinding: async (binding, options = {}) => {
      const state = get();
      if (state.profile === null) {
        return false;
      }
      const existing = state.profile.providers;
      const previousId = options.previousId ?? null;
      const nextProviders: LlmProviderBinding[] = existing
        .filter(
          (provider) =>
            provider.id !== previousId && provider.id !== binding.id,
        )
        .concat(binding);
      const currentActive = state.profile.activeProviderId;
      const nextActive =
        options.makeActive === true ||
        currentActive === undefined ||
        (previousId !== null && currentActive === previousId)
          ? binding.id
          : currentActive !== undefined &&
              nextProviders.some((provider) => provider.id === currentActive)
            ? currentActive
            : nextProviders[0]?.id;
      const previousProfile = state.profile;
      const previousSelected = state.agentSelectedProviderId;
      const previousSessions = state.agentSessionStatesById;
      const previousSessionsList = state.agentSessions;
      const previousRuntime = state.privacyCostSettings.agentRuntime;
      const nextProfile = normalizeProfileConfig({
        ...state.profile,
        providers: nextProviders,
        activeProviderId: nextActive,
      });
      const t = getWorkbenchTranslations(state.locale);
      set({
        profile: nextProfile,
        providerError: null,
        providerNotice: t.settingsProviderSavedNotice,
      });
      const bridge = getBridge();
      if (bridge?.updateProfile !== undefined) {
        try {
          await bridge.updateProfile({
            providers: nextProviders,
            activeProviderId: nextActive ?? null,
          });
        } catch (err: unknown) {
          set({
            profile: previousProfile,
            providerNotice: null,
            providerError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }
      const presets = resolveAgentProviderPresets(
        nextProfile,
        state.activePluginContributions,
      );
      const targetPreset =
        (nextActive !== undefined
          ? presets.find((preset) => preset.id === nextActive)
          : undefined) ?? presets[0];
      if (targetPreset !== undefined) {
        applyAgentProviderSelection(targetPreset, undefined, {
          profileDriven: true,
        });
      } else {
        set({
          agentSelectedProviderId: previousSelected,
          agentSessionStatesById: previousSessions,
          agentSessions: previousSessionsList,
          privacyCostSettings: {
            ...get().privacyCostSettings,
            agentRuntime: previousRuntime,
          },
        });
      }
      return true;
    },

    removeProviderBinding: async (providerId) => {
      const state = get();
      if (state.profile === null) {
        return false;
      }
      const nextProviders = state.profile.providers.filter(
        (provider) => provider.id !== providerId,
      );
      if (nextProviders.length === state.profile.providers.length) {
        return false;
      }
      const currentActive = state.profile.activeProviderId;
      const airGapped = state.privacyCostSettings.airGapped;
      const isSelectableUnderAirGap = (
        provider: LlmProviderBinding | undefined,
      ): provider is LlmProviderBinding =>
        provider !== undefined &&
        !(
          airGapped &&
          classifyProviderEndpointForUi(provider.endpointUrl) === "cloud"
        );
      const currentProvider = nextProviders.find(
        (provider) => provider.id === currentActive,
      );
      const nextActive =
        currentActive !== providerId && isSelectableUnderAirGap(currentProvider)
          ? currentProvider.id
          : nextProviders.find((provider) => isSelectableUnderAirGap(provider))
              ?.id;
      const previousProfile = state.profile;
      const previousSelected = state.agentSelectedProviderId;
      const previousSessions = state.agentSessionStatesById;
      const previousSessionsList = state.agentSessions;
      const previousRuntime = state.privacyCostSettings.agentRuntime;
      const nextProfile = normalizeProfileConfig({
        ...state.profile,
        providers: nextProviders,
        activeProviderId: nextActive,
      });
      const t = getWorkbenchTranslations(state.locale);
      set({
        profile: nextProfile,
        providerError: null,
        providerNotice: t.settingsProviderRemovedNotice,
      });
      const bridge = getBridge();
      if (bridge?.updateProfile !== undefined) {
        try {
          await bridge.updateProfile({
            providers: nextProviders,
            activeProviderId: nextActive ?? null,
          });
        } catch (err: unknown) {
          set({
            profile: previousProfile,
            providerNotice: null,
            providerError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }
      const presets = resolveAgentProviderPresets(
        nextProfile,
        state.activePluginContributions,
      );
      const targetPreset =
        (nextActive !== undefined
          ? presets.find((preset) => preset.id === nextActive)
          : undefined) ?? presets[0];
      if (targetPreset !== undefined) {
        applyAgentProviderSelection(targetPreset, undefined, {
          profileDriven: true,
        });
      } else {
        set({
          agentSelectedProviderId: previousSelected,
          agentSessionStatesById: previousSessions,
          agentSessions: previousSessionsList,
          privacyCostSettings: {
            ...get().privacyCostSettings,
            agentRuntime: previousRuntime,
          },
        });
      }
      return true;
    },

    selectActiveProvider: async (providerId) => {
      const state = get();
      if (state.profile === null) {
        return false;
      }
      const binding = state.profile.providers.find(
        (provider) => provider.id === providerId,
      );
      if (binding === undefined) {
        return false;
      }
      const t = getWorkbenchTranslations(state.locale);
      if (
        state.privacyCostSettings.airGapped &&
        classifyProviderEndpointForUi(binding.endpointUrl) === "cloud"
      ) {
        set({
          providerNotice: null,
          providerError: t.settingsProviderErrorAirGapActiveBlocked,
        });
        return false;
      }
      const previousProfile = state.profile;
      const nextProfile = normalizeProfileConfig({
        ...state.profile,
        activeProviderId: providerId,
      });
      set({
        profile: nextProfile,
        providerError: null,
        providerNotice: t.settingsProviderActiveNotice,
      });
      const bridge = getBridge();
      if (bridge?.updateProfile !== undefined) {
        try {
          await bridge.updateProfile({ activeProviderId: providerId });
        } catch (err: unknown) {
          set({
            profile: previousProfile,
            providerNotice: null,
            providerError: sanitizeUserErrorMessage(err, state.locale),
          });
          return false;
        }
      }
      const presets = resolveAgentProviderPresets(
        nextProfile,
        state.activePluginContributions,
      );
      const match = presets.find((preset) => preset.id === providerId);
      if (match !== undefined) {
        applyAgentProviderSelection(match, undefined, {
          profileDriven: true,
        });
      }
      return true;
    },

    storeProviderCredential: async (input) => {
      const state = get();
      const bridge = getBridge();
      const t = getWorkbenchTranslations(state.locale);
      if (bridge?.storeCredential === undefined) {
        set({
          providerNotice: null,
          providerError: t.settingsProviderErrorKeychainUnavailable,
        });
        return false;
      }
      try {
        const res = await bridge.storeCredential({
          keyRef: input.keyRef.trim(),
          secret: input.secret,
          ...(input.providerId !== undefined
            ? { providerId: input.providerId.trim() }
            : {}),
          ...(input.label !== undefined ? { label: input.label.trim() } : {}),
          ...(input.headerName !== undefined
            ? { headerName: input.headerName }
            : {}),
          ...(input.scheme !== undefined ? { scheme: input.scheme } : {}),
        });
        set((prev) => ({
          credentialRefs: [
            ...prev.credentialRefs.filter(
              (entry) => entry.keyRef !== res.entry.keyRef,
            ),
            res.entry,
          ],
          providerError: null,
          providerNotice: t.settingsProviderCredentialStoredNotice,
        }));
        return true;
      } catch (err: unknown) {
        set({
          providerNotice: null,
          providerError: sanitizeUserErrorMessage(err, state.locale),
        });
        return false;
      }
    },

    deleteProviderCredential: async (keyRef) => {
      const state = get();
      const bridge = getBridge();
      const t = getWorkbenchTranslations(state.locale);
      if (bridge?.deleteCredential === undefined) {
        set({
          providerNotice: null,
          providerError: t.settingsProviderErrorKeychainUnavailable,
        });
        return false;
      }
      try {
        await bridge.deleteCredential({ keyRef });
        set((prev) => ({
          credentialRefs: prev.credentialRefs.filter(
            (entry) => entry.keyRef !== keyRef,
          ),
          providerError: null,
          providerNotice: t.settingsProviderCredentialDeletedNotice,
        }));
        return true;
      } catch (err: unknown) {
        set({
          providerNotice: null,
          providerError: sanitizeUserErrorMessage(err, state.locale),
        });
        return false;
      }
    },
  };
}
