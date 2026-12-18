import { verifyK5CitationSpan } from "@kveria/editor";
import { countGroundedEvidenceCards } from "../helpers/demo-data.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type { EvidenceCard } from "../types.ts";

type RecoverySlice = Pick<
  WorkbenchState,
  | "runRecoveryAction"
  | "dismissRecoveryBanner"
  | "openMapFoldersDialog"
  | "closeMapFoldersDialog"
  | "refreshVaultMountStatus"
  | "locateMountSourceFolder"
  | "keepMountSourceOffline"
  | "keepAllUnresolvedSourcesOffline"
  | "clearMountSourceOverride"
>;

/**
 * Manages recovery banner actions and vault mount status/dialog actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createRecoverySlice(ctx: WorkbenchSliceContext): RecoverySlice {
  const {
    applyLocalMountOverrideReport,
    findNodeInTree,
    get,
    getBridge,
    markSourcesSynced,
    refreshGraphIfNeeded,
    set,
    syncVaultTreeFromBridge,
  } = ctx;
  return {
    runRecoveryAction: async (action, options = {}) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const bridge = getBridge();

      if (action === "rebuild-cache") {
        set({
          recoveryNotice: t.recoveryCacheRebuilt,
          recoveryError: null,
        });
        return;
      }

      if (action === "locate-moved-folder") {
        let pickedFolderUri = options.nextRootUri;
        if (
          pickedFolderUri === undefined &&
          bridge?.openDialogPath !== undefined
        ) {
          try {
            const dialogRes = await bridge.openDialogPath({
              mode: "open-folder",
            });
            if (dialogRes.canceled || dialogRes.filePaths.length === 0) {
              return;
            }
            pickedFolderUri = dialogRes.filePaths[0];
          } catch (err: unknown) {
            set({
              recoveryNotice: null,
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
            return;
          }
        }

        const current = get();
        const prevSources = current.explorerSources;
        const prevCards = current.evidenceCards;
        const prevCount = current.groundedCardCount;
        const targetNode =
          options.sourceNodeId !== undefined
            ? findNodeInTree(current.explorerSources, options.sourceNodeId)
            : null;
        const nextSources = markSourcesSynced(
          current.explorerSources,
          options.sourceNodeId,
        );
        const nextCards = current.evidenceCards.map((card) =>
          card.status === "relocated"
            ? {
                ...card,
                status: "grounded" as const,
                previousPath: undefined,
              }
            : card,
        );
        set({
          explorerSources: nextSources,
          evidenceCards: nextCards,
          groundedCardCount: countGroundedEvidenceCards(nextCards),
          recoveryNotice: t.recoveryLocateSuccess,
          recoveryError: null,
        });

        if (
          bridge?.relocateVaultSource !== undefined &&
          current.activeVault !== null
        ) {
          const sourceRefId =
            targetNode?.sourceRefId ??
            current.activeVault.sources[0]?.id ??
            "primary-notes";
          const nextRootUri =
            pickedFolderUri ??
            targetNode?.path ??
            current.activeVault.sources[0]?.rootUri ??
            "$KVERIA_VAULT_PATH/quickstart";
          try {
            await bridge.relocateVaultSource({
              vaultIdOrPath: current.activeVault.id,
              sourceRefId,
              nextRootUri,
            });
            if (bridge.scanVaultTree !== undefined) {
              await syncVaultTreeFromBridge(bridge, current.activeVault.id);
            }
          } catch (err: unknown) {
            set({
              explorerSources: prevSources,
              evidenceCards: prevCards,
              groundedCardCount: prevCount,
              recoveryNotice: null,
              recoveryError: sanitizeUserErrorMessage(err, get().locale),
            });
          }
        }
        return;
      }

      let hasStale = false;
      const verifiedCards: EvidenceCard[] = state.evidenceCards.map((card) => {
        if (card.targetKind !== "note" || card.k5Span === undefined) {
          return card;
        }
        const check = verifyK5CitationSpan(
          state.activeDocumentText,
          card.k5Span,
        );
        if (check.valid) {
          if (card.status === "relocated") {
            return card;
          }
          return {
            ...card,
            status: "grounded",
            verificationReason: undefined,
          };
        }
        hasStale = true;
        return {
          ...card,
          status: "stale",
          verificationReason: check.reason,
        };
      });

      set({
        evidenceCards: verifiedCards,
        groundedCardCount: countGroundedEvidenceCards(verifiedCards),
        recoveryNotice: hasStale
          ? t.recoveryCitationsStaleDetected
          : t.recoveryCitationsVerifiedOk,
        recoveryError: null,
      });

      if (bridge?.runDoctor !== undefined && state.activeVault !== null) {
        try {
          await bridge.runDoctor({
            vaultId: state.activeVault.id,
            checkHorizons: true,
            checkCharCutoffs: true,
          });
        } catch (err: unknown) {
          set({
            recoveryNotice: null,
            recoveryError: sanitizeUserErrorMessage(err, get().locale),
          });
        }
      }
    },

    dismissRecoveryBanner: () => {
      set({ recoveryNotice: null, recoveryError: null });
    },

    openMapFoldersDialog: () => {
      set({
        mapFoldersDialogOpen: true,
        mapFoldersAutoPrompted: false,
        mapFoldersError: null,
      });
      const bridge = getBridge();
      if (
        bridge?.getVaultMountStatus !== undefined &&
        get().activeVault !== null
      ) {
        void get().refreshVaultMountStatus();
      }
    },

    closeMapFoldersDialog: () => {
      set({
        mapFoldersDialogOpen: false,
        mapFoldersAutoPrompted: false,
        mapFoldersBusySourceId: null,
        mapFoldersError: null,
      });
    },

    refreshVaultMountStatus: async () => {
      const state = get();
      const bridge = getBridge();
      if (
        state.activeVault === null ||
        bridge?.getVaultMountStatus === undefined
      ) {
        return state.vaultMountReport;
      }
      try {
        const report = await bridge.getVaultMountStatus({
          vaultId: state.activeVault.id,
        });
        set({ vaultMountReport: report });
        return report;
      } catch (err: unknown) {
        set({
          mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
        });
        return null;
      }
    },

    locateMountSourceFolder: async (sourceRefId, explicitFolderPath) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      set({
        mapFoldersBusySourceId: sourceRefId,
        mapFoldersError: null,
      });

      let folderPath = explicitFolderPath?.trim();
      if (
        (folderPath === undefined || folderPath.length === 0) &&
        bridge?.openDialogPath !== undefined
      ) {
        try {
          const picked = await bridge.openDialogPath({
            mode: "open-folder",
            title: getWorkbenchTranslations(state.locale).mapFoldersDialogTitle,
          });
          if (picked.canceled || picked.filePaths.length === 0) {
            set({ mapFoldersBusySourceId: null });
            return false;
          }
          folderPath = picked.filePaths[0];
        } catch (err: unknown) {
          set({
            mapFoldersBusySourceId: null,
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }

      if (folderPath === undefined || folderPath.length === 0) {
        set({ mapFoldersBusySourceId: null });
        return false;
      }

      if (bridge?.setVaultMountOverride !== undefined) {
        try {
          const res = await bridge.setVaultMountOverride({
            vaultId: state.activeVault.id,
            sourceRefId,
            localRootUriOrPath: folderPath,
          });
          set({
            vaultMountReport: res.mountReport,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
          });
          await syncVaultTreeFromBridge(bridge, state.activeVault.id);
          if (get().activeTabId === "graph") {
            refreshGraphIfNeeded(false);
          }
          const cur = get();
          if (
            cur.mapFoldersAutoPrompted &&
            res.mountReport.unresolvedCount === 0
          ) {
            set({
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            mapFoldersBusySourceId: null,
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }

      const nextReport = applyLocalMountOverrideReport(
        get().vaultMountReport,
        sourceRefId,
        (src) => ({
          ...src,
          state: "resolved" as const,
          origin: "local-override" as const,
          resolvedPath: folderPath,
          override: {
            localRootUriOrPath: folderPath,
            updatedAt: new Date().toISOString(),
          },
          reason: undefined,
        }),
      );
      set((prev) => ({
        vaultMountReport: nextReport,
        explorerSources: prev.explorerSources.map((node) =>
          node.sourceRefId === sourceRefId
            ? { ...node, path: folderPath, status: "synced" as const }
            : node,
        ),
        mapFoldersBusySourceId: null,
        mapFoldersError: null,
        ...(prev.mapFoldersAutoPrompted &&
        nextReport !== null &&
        nextReport.unresolvedCount === 0
          ? {
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
            }
          : {}),
      }));
      return true;
    },

    keepMountSourceOffline: async (sourceRefId) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      set({
        mapFoldersBusySourceId: sourceRefId,
        mapFoldersError: null,
      });

      if (bridge?.setVaultMountOverride !== undefined) {
        try {
          const res = await bridge.setVaultMountOverride({
            vaultId: state.activeVault.id,
            sourceRefId,
            offlineOnDevice: true,
          });
          set({
            vaultMountReport: res.mountReport,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
          });
          await syncVaultTreeFromBridge(bridge, state.activeVault.id);
          const cur = get();
          if (
            cur.mapFoldersAutoPrompted &&
            res.mountReport.unresolvedCount === 0
          ) {
            set({
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            mapFoldersBusySourceId: null,
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }

      const nextReport = applyLocalMountOverrideReport(
        get().vaultMountReport,
        sourceRefId,
        (src) => ({
          ...src,
          state: "offline_on_device" as const,
          origin: "offline-override" as const,
          resolvedPath: undefined,
          override: {
            ...src.override,
            offlineOnDevice: true,
            updatedAt: new Date().toISOString(),
          },
          reason: "Marked offline on this device in vault-mounts.json.",
        }),
      );
      if (nextReport !== null) {
        set((prev) => ({
          vaultMountReport: nextReport,
          explorerSources: prev.explorerSources.map((node) =>
            node.sourceRefId === sourceRefId
              ? { ...node, status: "offline" as const, children: [] }
              : node,
          ),
          mapFoldersBusySourceId: null,
          ...(prev.mapFoldersAutoPrompted && nextReport.unresolvedCount === 0
            ? {
                mapFoldersDialogOpen: false,
                mapFoldersAutoPrompted: false,
              }
            : {}),
        }));
      } else {
        set({ mapFoldersBusySourceId: null });
      }
      return true;
    },

    keepAllUnresolvedSourcesOffline: async () => {
      const state = get();
      const report = state.vaultMountReport;
      const firstUnresolved = report?.unresolvedSources[0];
      if (
        state.activeVault === null ||
        report === null ||
        firstUnresolved === undefined
      ) {
        return true;
      }
      const bridge = getBridge();
      if (bridge?.setVaultMountOverride !== undefined) {
        set({
          mapFoldersBusySourceId: firstUnresolved.sourceRefId,
          mapFoldersError: null,
        });
        try {
          let latestReport = report;
          for (const src of report.unresolvedSources) {
            const res = await bridge.setVaultMountOverride({
              vaultId: state.activeVault.id,
              sourceRefId: src.sourceRefId,
              offlineOnDevice: true,
            });
            latestReport = res.mountReport;
          }
          set({
            vaultMountReport: latestReport,
            mapFoldersBusySourceId: null,
            mapFoldersError: null,
          });
          await syncVaultTreeFromBridge(bridge, state.activeVault.id);
          const cur = get();
          if (
            cur.mapFoldersAutoPrompted &&
            latestReport.unresolvedCount === 0
          ) {
            set({
              mapFoldersDialogOpen: false,
              mapFoldersAutoPrompted: false,
            });
          }
          return true;
        } catch (err: unknown) {
          set({
            mapFoldersBusySourceId: null,
            mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
          });
          return false;
        }
      }

      for (const src of report.unresolvedSources) {
        const ok = await get().keepMountSourceOffline(src.sourceRefId);
        if (!ok) {
          return false;
        }
      }
      return true;
    },

    clearMountSourceOverride: async (sourceRefId) => {
      const state = get();
      if (state.activeVault === null) {
        return false;
      }
      const bridge = getBridge();
      if (bridge?.setVaultMountOverride === undefined) {
        return false;
      }
      set({
        mapFoldersBusySourceId: sourceRefId,
        mapFoldersError: null,
      });
      try {
        const res = await bridge.setVaultMountOverride({
          vaultId: state.activeVault.id,
          sourceRefId,
          clearOverride: true,
        });
        set({
          vaultMountReport: res.mountReport,
          mapFoldersBusySourceId: null,
          mapFoldersError: null,
        });
        await syncVaultTreeFromBridge(bridge, state.activeVault.id);
        return true;
      } catch (err: unknown) {
        set({
          mapFoldersBusySourceId: null,
          mapFoldersError: sanitizeUserErrorMessage(err, get().locale),
        });
        return false;
      }
    },
  };
}
