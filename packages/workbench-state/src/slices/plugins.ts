import { computeUtf8Sha256Hex } from "@kveria/editor";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type { BridgePluginListItem, InstalledPluginEntry } from "../types.ts";

type PluginsSlice = Pick<
  WorkbenchState,
  | "refreshPluginsFromBridge"
  | "openPluginConsentDialog"
  | "closePluginConsentDialog"
  | "togglePluginEnabled"
  | "togglePluginVaultOverride"
  | "approvePluginConsent"
  | "cancelPluginConsent"
  | "retryPlugin"
  | "importLocalKvpkgPlugin"
  | "dismissPluginBanner"
>;

/**
 * Manages plugin lifecycle, consent, enablement, and bridge refresh actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createPluginsSlice(ctx: WorkbenchSliceContext): PluginsSlice {
  const {
    get,
    getBridge,
    mapBridgePluginToEntry,
    refreshActivePluginContributions,
    set,
    upsertPluginEntry,
  } = ctx;
  return {
    refreshPluginsFromBridge: async () => {
      const bridge = getBridge();
      if (
        bridge?.listPlugins === undefined &&
        bridge?.getActivePluginContributions === undefined
      ) {
        return;
      }
      try {
        const vaultId = get().activeVault?.id;
        const [res, contribRes] = await Promise.all([
          bridge.listPlugins !== undefined
            ? bridge.listPlugins(
                vaultId !== undefined ? { vaultId } : undefined,
              )
            : Promise.resolve(null),
          bridge.getActivePluginContributions !== undefined
            ? bridge
                .getActivePluginContributions(
                  vaultId !== undefined ? { vaultId } : undefined,
                )
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        set((prev) => {
          const entries =
            res !== null
              ? res.plugins.map(mapBridgePluginToEntry)
              : prev.installedPlugins;
          const escalated = entries.find(
            (p) => p.activationStatus === "escalation_paused",
          );
          return {
            installedPlugins: entries,
            ...(contribRes !== null
              ? {
                  activePluginContributions: contribRes.catalog,
                  pluginViewerHints: contribRes.viewerHints,
                }
              : {}),
            pendingConsentPluginId:
              prev.pendingConsentPluginId ?? escalated?.id ?? null,
          };
        });
      } catch (err: unknown) {
        set({
          pluginError: sanitizeUserErrorMessage(err, get().locale),
        });
      }
    },

    openPluginConsentDialog: (pluginId) => {
      set({ pendingConsentPluginId: pluginId });
    },

    closePluginConsentDialog: () => {
      set({ pendingConsentPluginId: null });
    },

    togglePluginEnabled: (pluginId) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const current = state.installedPlugins.find((p) => p.id === pluginId);
      if (current === undefined) {
        return;
      }

      const bridge = getBridge();
      if (
        bridge?.enablePlugin === undefined ||
        bridge?.disablePlugin === undefined
      ) {
        set((prev) => ({
          installedPlugins: prev.installedPlugins.map((plugin) => {
            if (plugin.id !== pluginId) {
              return plugin;
            }
            const nextEnabled = !plugin.enabled;
            return {
              ...plugin,
              enabled: nextEnabled,
              faultStatus: nextEnabled ? "healthy" : "disabled",
              activationStatus: nextEnabled ? "active" : "disabled",
            };
          }),
        }));
        return;
      }

      if (current.enabled) {
        return bridge.disablePlugin({ pluginId, scope: "profile" }).then(
          async (res) => {
            const updated = mapBridgePluginToEntry(res.plugin);
            set((prev) => ({
              installedPlugins: upsertPluginEntry(
                prev.installedPlugins,
                updated,
              ),
              pendingConsentPluginId:
                prev.pendingConsentPluginId === pluginId
                  ? null
                  : prev.pendingConsentPluginId,
              pluginNotice: t.settingsPluginDisabledNotice,
              pluginError: null,
            }));
            await refreshActivePluginContributions(set, get().activeVault?.id);
          },
          (err: unknown) => {
            set({
              pluginNotice: null,
              pluginError: sanitizeUserErrorMessage(err, get().locale),
            });
          },
        );
      }

      return bridge.enablePlugin({ pluginId, scope: "profile" }).then(
        async (res) => {
          const updated = mapBridgePluginToEntry(res.plugin);
          const needsConsent =
            res.status === "consent_required" ||
            res.status === "escalation_paused";
          set((prev) => ({
            installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
            pendingConsentPluginId: needsConsent
              ? pluginId
              : prev.pendingConsentPluginId,
            pluginNotice:
              res.status === "active" ? t.settingsPluginActivatedNotice : null,
            pluginError:
              res.status === "error"
                ? sanitizeUserErrorMessage(
                    res.error ?? "INTERNAL_ERROR",
                    get().locale,
                  )
                : null,
          }));
          await refreshActivePluginContributions(set, get().activeVault?.id);
        },
        (err: unknown) => {
          set({
            pluginNotice: null,
            pluginError: sanitizeUserErrorMessage(err, get().locale),
          });
        },
      );
    },

    togglePluginVaultOverride: async (pluginId, enabledInVault) => {
      const state = get();
      const vaultId = state.activeVault?.id;
      if (vaultId === undefined) {
        return;
      }
      const bridge = getBridge();
      if (
        bridge?.enablePlugin === undefined ||
        bridge?.disablePlugin === undefined
      ) {
        set((prev) => ({
          installedPlugins: prev.installedPlugins.map((plugin) =>
            plugin.id === pluginId
              ? { ...plugin, vaultEnabled: enabledInVault }
              : plugin,
          ),
        }));
        return;
      }
      try {
        const res = enabledInVault
          ? await bridge.enablePlugin({ pluginId, scope: "vault", vaultId })
          : await bridge.disablePlugin({
              pluginId,
              scope: "vault",
              vaultId,
            });
        const updated = mapBridgePluginToEntry(res.plugin);
        set((prev) => ({
          installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
          pluginError: null,
        }));
        await refreshActivePluginContributions(set, vaultId);
      } catch (err: unknown) {
        set({
          pluginNotice: null,
          pluginError: sanitizeUserErrorMessage(err, get().locale),
        });
      }
    },

    approvePluginConsent: async (pluginId, capabilities) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const bridge = getBridge();
      if (bridge?.grantPluginCapabilities === undefined) {
        set((prev) => ({
          installedPlugins: prev.installedPlugins.map((p) =>
            p.id === pluginId
              ? {
                  ...p,
                  enabled: true,
                  faultStatus: "healthy",
                  activationStatus: "active",
                  grantedCapabilities: capabilities ?? p.capabilities,
                  capabilityDiff: undefined,
                  error: undefined,
                }
              : p,
          ),
          pendingConsentPluginId: null,
          pluginNotice: t.settingsPluginActivatedNotice,
          pluginError: null,
        }));
        return true;
      }
      try {
        const res = await bridge.grantPluginCapabilities({
          pluginId,
          ...(capabilities !== undefined ? { capabilities } : {}),
          autoActivate: true,
        });
        const updated = mapBridgePluginToEntry(res.plugin);
        set((prev) => ({
          installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
          pendingConsentPluginId: null,
          pluginNotice:
            res.status === "active" ? t.settingsPluginActivatedNotice : null,
          pluginError:
            res.status === "error"
              ? sanitizeUserErrorMessage(
                  res.error ?? "INTERNAL_ERROR",
                  get().locale,
                )
              : null,
        }));
        await refreshActivePluginContributions(set, get().activeVault?.id);
        return res.status === "active";
      } catch (err: unknown) {
        set({
          pendingConsentPluginId: null,
          pluginNotice: null,
          pluginError: sanitizeUserErrorMessage(err, get().locale),
        });
        return false;
      }
    },

    cancelPluginConsent: async (pluginId) => {
      const state = get();
      const plugin = state.installedPlugins.find((p) => p.id === pluginId);
      set({ pendingConsentPluginId: null });
      if (
        plugin?.capabilityDiff?.reason === "initial-consent" &&
        getBridge()?.disablePlugin !== undefined
      ) {
        try {
          const res = await getBridge()!.disablePlugin!({
            pluginId,
            scope: "profile",
          });
          const updated = mapBridgePluginToEntry(res.plugin);
          set((prev) => ({
            installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
          }));
          await refreshActivePluginContributions(set, get().activeVault?.id);
        } catch {
          // Keep dialog closed cleanly.
        }
      }
    },

    retryPlugin: async (pluginId) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const bridge = getBridge();
      if (bridge?.retryPlugin === undefined) {
        set((prev) => ({
          installedPlugins: prev.installedPlugins.map((p) =>
            p.id === pluginId
              ? {
                  ...p,
                  enabled: true,
                  faultStatus: "healthy",
                  activationStatus: "active",
                  error: undefined,
                }
              : p,
          ),
          pluginNotice: t.settingsPluginActivatedNotice,
          pluginError: null,
        }));
        return true;
      }
      try {
        const res = await bridge.retryPlugin({ pluginId });
        const updated = mapBridgePluginToEntry(res.plugin);
        const needsConsent =
          res.status === "consent_required" ||
          res.status === "escalation_paused";
        set((prev) => ({
          installedPlugins: upsertPluginEntry(prev.installedPlugins, updated),
          pendingConsentPluginId: needsConsent
            ? pluginId
            : prev.pendingConsentPluginId,
          pluginNotice:
            res.status === "active" ? t.settingsPluginActivatedNotice : null,
          pluginError:
            res.status === "error"
              ? sanitizeUserErrorMessage(
                  res.error ?? "INTERNAL_ERROR",
                  get().locale,
                )
              : null,
        }));
        await refreshActivePluginContributions(set, get().activeVault?.id);
        return res.status === "active";
      } catch (err: unknown) {
        set({
          pluginNotice: null,
          pluginError: sanitizeUserErrorMessage(err, get().locale),
        });
        return false;
      }
    },

    importLocalKvpkgPlugin: (bundlePathOrName) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const trimmed = bundlePathOrName.trim();
      const hasTraversal = trimmed.split(/[\\/]+/).includes("..");
      if (
        trimmed.length === 0 ||
        hasTraversal ||
        !trimmed.toLowerCase().endsWith(".kvpkg")
      ) {
        set({
          pluginNotice: null,
          pluginError: sanitizeUserErrorMessage(
            "PLUGIN_BUNDLE_INVALID",
            state.locale,
          ),
        });
        return Promise.resolve(false);
      }

      const basename = trimmed.split(/[\\/]/).pop() ?? trimmed;
      const slug = basename
        .replace(/\.kvpkg$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const fallbackPluginId = `local-${slug.length > 0 ? slug : "kvpkg-plugin"}`;
      const fallbackEntry: InstalledPluginEntry = {
        id: fallbackPluginId,
        name: basename.replace(/\.kvpkg$/i, ""),
        version: "0.1.0",
        runtime: "worker",
        license: "MIT",
        sha256: computeUtf8Sha256Hex(trimmed),
        capabilities: ["reader.archive", "fs.read.vault"],
        faultStatus: "healthy",
        enabled: true,
        activationStatus: "active",
        sourceBundleName: basename,
      };

      const bridge = getBridge();
      if (bridge?.installLocalPlugin !== undefined) {
        const prevPlugins = state.installedPlugins;
        return bridge
          .installLocalPlugin({
            bundlePath: trimmed,
          })
          .then(
            async (result) => {
              const lifecycle =
                typeof result === "object" &&
                result !== null &&
                "lifecycle" in result
                  ? (
                      result as {
                        readonly lifecycle?: BridgePluginListItem;
                      }
                    ).lifecycle
                  : undefined;
              if (lifecycle !== undefined) {
                const mapped = mapBridgePluginToEntry(lifecycle);
                const needsConsent =
                  mapped.activationStatus === "escalation_paused" ||
                  mapped.activationStatus === "consent_required";
                set((prev) => ({
                  installedPlugins: upsertPluginEntry(
                    prev.installedPlugins,
                    mapped,
                  ),
                  pendingConsentPluginId: needsConsent
                    ? mapped.id
                    : prev.pendingConsentPluginId,
                  pluginNotice: t.settingsImportKvpkgSuccess,
                  pluginError: null,
                }));
                await refreshActivePluginContributions(
                  set,
                  get().activeVault?.id,
                );
                return true;
              }

              const record =
                typeof result === "object" &&
                result !== null &&
                "lockRecord" in result
                  ? (
                      result as {
                        readonly lockRecord?: {
                          readonly id?: unknown;
                          readonly version?: unknown;
                          readonly runtime?: unknown;
                          readonly bundleSha256?: unknown;
                          readonly capabilities?: unknown;
                        };
                      }
                    ).lockRecord
                  : undefined;
              const resolvedId =
                typeof record?.id === "string" && record.id.length > 0
                  ? record.id
                  : fallbackEntry.id;
              const resolvedRuntime =
                record?.runtime === "worker" ||
                record?.runtime === "js-utility" ||
                record?.runtime === "wasm" ||
                record?.runtime === "mcp" ||
                record?.runtime === "sidecar" ||
                record?.runtime === "remote"
                  ? record.runtime
                  : fallbackEntry.runtime;
              const resolvedCapabilities = Array.isArray(record?.capabilities)
                ? record.capabilities.filter(
                    (c): c is string => typeof c === "string",
                  )
                : fallbackEntry.capabilities;
              const resolvedEntry: InstalledPluginEntry = {
                ...fallbackEntry,
                id: resolvedId,
                name: resolvedId,
                version:
                  typeof record?.version === "string" &&
                  record.version.length > 0
                    ? record.version
                    : fallbackEntry.version,
                runtime: resolvedRuntime,
                sha256:
                  typeof record?.bundleSha256 === "string" &&
                  record.bundleSha256.length > 0
                    ? record.bundleSha256
                    : fallbackEntry.sha256,
                capabilities: resolvedCapabilities,
              };
              const deduped = get().installedPlugins.filter(
                (p) => p.id !== resolvedEntry.id,
              );
              set({
                installedPlugins: [...deduped, resolvedEntry],
                pluginNotice: t.settingsImportKvpkgSuccess,
                pluginError: null,
              });
              if (bridge.listPlugins !== undefined) {
                await get().refreshPluginsFromBridge();
              }
              return true;
            },
            (err: unknown) => {
              set({
                installedPlugins: prevPlugins,
                pluginNotice: null,
                pluginError: sanitizeUserErrorMessage(err, get().locale),
              });
              return false;
            },
          );
      }

      const deduped = state.installedPlugins.filter(
        (p) => p.id !== fallbackEntry.id,
      );
      set({
        installedPlugins: [...deduped, fallbackEntry],
        pluginNotice: t.settingsImportKvpkgSuccess,
        pluginError: null,
      });
      return Promise.resolve(true);
    },

    dismissPluginBanner: () => {
      set({ pluginNotice: null, pluginError: null });
    },
  };
}
