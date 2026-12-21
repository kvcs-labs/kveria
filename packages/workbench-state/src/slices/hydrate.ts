import {
  DEFAULT_PROFILE_APPEARANCE,
  DEFAULT_PROFILE_AVATAR,
  DEFAULT_PROFILE_EDITOR_BEHAVIOR,
  DEFAULT_WORKSPACE_WM_CONFIG,
  getVaultAttachmentStorageMode,
  getVaultCompressOversizedImages,
  normalizeProfileConfig,
} from "@kveria/core";
import { resolveAgentProviderPresets } from "../helpers/agent-chat-helpers.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type HydrateSlice = Pick<WorkbenchState, "hydrateFromBridge">;

/**
 * Hydrates profile, vault, plugins, credentials, and graph state from the host bridge.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createHydrateSlice(ctx: WorkbenchSliceContext): HydrateSlice {
  const {
    DEFAULT_AGENT_SESSION_ID,
    applyPresetToSessionState,
    createInitialVaultData,
    get,
    getBridge,
    resolveVaultRestoreNotice,
    set,
    syncMountStatusAndAutoPrompt,
    syncVaultTreeFromBridge,
    upsertAgentSessionSummary,
  } = ctx;
  return {
    hydrateFromBridge: async (preferredNotePath, preferredAgentSessionId) => {
      const bridge = getBridge();
      if (bridge === undefined) {
        set({ hydrated: true });
        if (preferredNotePath !== undefined) {
          await get().loadNotePathIntoBuffer(preferredNotePath);
        }
        if (preferredAgentSessionId !== undefined) {
          await get().selectAgentSession(preferredAgentSessionId);
        }
        return;
      }
      try {
        if (bridge.getGpuStatus !== undefined) {
          try {
            const gpu = await bridge.getGpuStatus();
            set({ gpuStatus: gpu });
          } catch {
            // Ignore GPU status failure in headless browser stubs.
          }
        }
        if (bridge.getMcpStatus !== undefined) {
          try {
            const mcpStatus = await bridge.getMcpStatus();
            set({ mcpStatus, mcpStatusError: null });
          } catch (error: unknown) {
            set({
              mcpStatus: null,
              mcpStatusError: sanitizeUserErrorMessage(error, get().locale),
            });
          }
        }
        if (bridge.getProfile === undefined) {
          set({ hydrated: true });
          if (preferredNotePath !== undefined) {
            await get().loadNotePathIntoBuffer(preferredNotePath);
          }
          if (preferredAgentSessionId !== undefined) {
            await get().selectAgentSession(preferredAgentSessionId);
          }
          return;
        }
        const profileResult = await bridge.getProfile();
        if (profileResult.isFirstLaunch || profileResult.profile === null) {
          set({
            isFirstLaunch: true,
            hydrated: true,
            profileDir: `${profileResult.paths.profilesDir}/default`,
          });
          return;
        }
        const normalized = normalizeProfileConfig(profileResult.profile);
        const nextAppearance = normalized.appearance ?? {
          ...DEFAULT_PROFILE_APPEARANCE,
        };
        const nextEditorBehavior = normalized.editorBehavior ?? {
          ...DEFAULT_PROFILE_EDITOR_BEHAVIOR,
        };
        const nextWorkspaceWm = normalized.workspaceWm ?? {
          ...DEFAULT_WORKSPACE_WM_CONFIG,
        };
        const activeVault = profileResult.activeVault?.manifest ?? null;
        const initialMountReport =
          profileResult.activeVault?.mountReport ?? null;
        const vaultRestoreNotice =
          profileResult.vaultRestore?.attempted === true &&
          profileResult.vaultRestore.restored === false
            ? resolveVaultRestoreNotice(
                normalized.locale,
                profileResult.vaultRestore.failureReason,
              )
            : null;
        const initialAgentProviderId =
          normalized.activeProviderId !== undefined &&
          normalized.providers.some(
            (provider) => provider.id === normalized.activeProviderId,
          )
            ? normalized.activeProviderId
            : "builtin-local";
        const initialAgentPresets = resolveAgentProviderPresets(
          normalized,
          get().activePluginContributions,
        );
        const initialAgentPreset =
          initialAgentPresets.find(
            (preset) => preset.id === initialAgentProviderId,
          ) ?? initialAgentPresets[0]!;
        set((prev) => {
          const candidateSessionIds = Array.from(
            new Set([prev.activeAgentSessionId, DEFAULT_AGENT_SESSION_ID]),
          );
          let nextSessionStates = prev.agentSessionStatesById;
          let nextSessionSummaries = prev.agentSessions;
          for (const sessionId of candidateSessionIds) {
            const existingSession = prev.agentSessionStatesById[sessionId];
            if (existingSession === undefined) {
              continue;
            }
            const updatedSession = applyPresetToSessionState(
              existingSession,
              initialAgentPreset,
              {
                markCustomized: false,
                respectCustomization: true,
              },
            );
            if (updatedSession === existingSession) {
              continue;
            }
            nextSessionStates = {
              ...nextSessionStates,
              [sessionId]: updatedSession,
            };
            nextSessionSummaries = upsertAgentSessionSummary(
              nextSessionSummaries,
              updatedSession,
            );
          }
          const sessionsChanged =
            nextSessionStates !== prev.agentSessionStatesById;
          return {
            isFirstLaunch: false,
            hydrated: true,
            profile: normalized,
            profileDir: `${profileResult.paths.profilesDir}/${normalized.id}`,
            locale: normalized.locale,
            theme: normalized.theme,
            appearance: nextAppearance,
            editorBehavior: nextEditorBehavior,
            workspaceWm: nextWorkspaceWm,
            avatar: normalized.avatar ?? { ...DEFAULT_PROFILE_AVATAR },
            itemCustomizations: normalized.itemCustomizations ?? {},
            fileGroups: normalized.fileGroups ?? [],
            explorerViewMode: normalized.explorerViewMode ?? "tree",
            livePreviewEnabled: nextEditorBehavior.defaultViewMode !== "source",
            keymapOverrides: normalized.keymapOverrides,
            vimPreviewEnabled: normalized.vimPreviewEnabled,
            agentSelectedProviderId: initialAgentProviderId,
            hardwareAcceleration: normalized.hardwareAcceleration ?? true,
            privacyCostSettings: {
              ...prev.privacyCostSettings,
              airGapped: normalized.airGapped ?? false,
              agentRuntime: initialAgentPreset.runtime,
            },
            activeVault,
            vaultRestoreNotice,
            vaultMountReport: initialMountReport,
            mapFoldersDialogOpen: false,
            mapFoldersAutoPrompted: false,
            mapFoldersError: null,
            ...(sessionsChanged
              ? {
                  agentSessionStatesById: nextSessionStates,
                  agentSessions: nextSessionSummaries,
                }
              : {}),
            ...(activeVault !== null
              ? {
                  attachmentStorageMode:
                    getVaultAttachmentStorageMode(activeVault),
                  compressOversizedImages:
                    getVaultCompressOversizedImages(activeVault),
                }
              : {}),
          };
        });

        if (activeVault !== null) {
          if (bridge.scanVaultTree !== undefined) {
            await syncVaultTreeFromBridge(
              bridge,
              activeVault.id,
              preferredNotePath,
            );
          } else {
            const rootUri =
              activeVault.sources[0]?.rootUri ??
              "$KVERIA_VAULT_PATH/quickstart";
            const seeded = createInitialVaultData(
              rootUri,
              get().activeDocumentText,
            );
            set({
              explorerSources: seeded.explorerSources,
              evidenceCards: seeded.evidenceCards,
              groundedCardCount: seeded.groundedCardCount,
            });
          }
          await syncMountStatusAndAutoPrompt(bridge, activeVault.id);
          if (
            preferredNotePath !== undefined &&
            get().activeNotePath !== preferredNotePath
          ) {
            await get().loadNotePathIntoBuffer(preferredNotePath);
          }
          if (bridge.listAgentSessions !== undefined) {
            void get().refreshAgentSessionsFromBridge();
          }
          if (preferredAgentSessionId !== undefined) {
            await get().selectAgentSession(preferredAgentSessionId);
          }
        } else if (preferredAgentSessionId !== undefined) {
          await get().selectAgentSession(preferredAgentSessionId);
        }
        if (
          bridge.listPlugins !== undefined ||
          bridge.getActivePluginContributions !== undefined
        ) {
          await get().refreshPluginsFromBridge();
        }
        if (bridge.listCredentials !== undefined) {
          void get().refreshCredentialRefs();
        }
      } catch {
        set({ hydrated: true });
      }
    },
  };
}
