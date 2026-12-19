import { validatePluginHostThemeContribution } from "../kvpkg/themes-parser.ts";
import type { PluginLifecycleManager } from "../lifecycle/manager.ts";
import type { ActivePluginThemeEntry } from "../lifecycle/types.ts";
import type { PluginHostThemeContribution } from "../host/types.ts";

const PLUGIN_ID_RE = /^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/;
const THEME_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SELECTION_ID_RE =
  /^plugin:([a-z0-9]+(?:\.[a-z0-9-]+){1,5}):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;

/** Resolution outcome returned by {@link PluginThemeRegistry.resolveSelection}. */
export interface PluginThemeSelectionResolution {
  /** Persisted selection id when one was supplied. */
  readonly selectionId?: string;
  /** Resolution status (`"none"`, `"active"`, `"missing"`, or `"invalid"`). */
  readonly status: "none" | "active" | "missing" | "invalid";
  /** Active validated theme entry when `status === "active"`. */
  readonly entry?: ActivePluginThemeEntry;
}

/** Minimal lifecycle manager contract consumed by {@link PluginThemeRegistry}. */
export interface PluginThemeRegistryManager {
  /** Returns the active contribution catalog filtered by policy. */
  getActiveContributions(): {
    readonly themes: readonly ActivePluginThemeEntry[];
  };
}

/** Options accepted by {@link createPluginThemeRegistry}. */
export interface PluginThemeRegistryOptions {
  /** Active plugin lifecycle manager (or compatible test double). */
  readonly manager: Pick<PluginLifecycleManager, "getActiveContributions"> &
    PluginThemeRegistryManager;
}

/**
 * Host-side theme registry exposing active validated token-only plugin themes
 * filtered by effective Profile + Vault `ui:theme` capability grants, with
 * fail-closed selection resolution by persisted id (`plugin:<pluginId>:<themeId>`).
 */
export class PluginThemeRegistry {
  private readonly manager: PluginThemeRegistryManager;

  /**
   * Creates a `PluginThemeRegistry` bound to the active lifecycle manager.
   *
   * @param options Manager reference used for catalog reads.
   */
  constructor(options: PluginThemeRegistryOptions) {
    this.manager = options.manager;
  }

  /**
   * Lists active validated theme entries whose effective policy grants
   * `ui:theme`. Invalid descriptors are skipped fail-closed.
   *
   * Time Complexity: O(T * K), where T is active themes and K fixed token count.
   * Space Complexity: O(T).
   *
   * @returns Deterministic list of active theme entries.
   */
  listActiveThemes(): readonly ActivePluginThemeEntry[] {
    const catalog = this.manager.getActiveContributions();
    const out: ActivePluginThemeEntry[] = [];
    for (const entry of catalog.themes ?? []) {
      if (
        !PLUGIN_ID_RE.test(entry.pluginId) ||
        typeof entry.theme?.id !== "string" ||
        !THEME_ID_RE.test(entry.theme.id) ||
        !entry.grantedCapabilities.includes("ui:theme")
      ) {
        continue;
      }
      try {
        const theme: PluginHostThemeContribution =
          validatePluginHostThemeContribution(
            entry.theme,
            `themes.${entry.pluginId}.${entry.theme.id}`,
          );
        out.push({ ...entry, theme });
      } catch {
        // Invalid theme descriptors are not exposed to the renderer.
      }
    }
    return out;
  }

  /**
   * Finds one active validated theme by owning plugin id and theme id.
   *
   * Time Complexity: O(T).
   * Space Complexity: O(1).
   *
   * @param pluginId Owning reverse-DNS plugin identifier.
   * @param themeId Theme identifier within the plugin.
   * @returns Matching active entry, or `undefined`.
   */
  getActiveTheme(
    pluginId: string,
    themeId: string,
  ): ActivePluginThemeEntry | undefined {
    return this.listActiveThemes().find(
      (entry) => entry.pluginId === pluginId && entry.theme.id === themeId,
    );
  }

  /**
   * Resolves a persisted `plugin:<pluginId>:<themeId>` selection against the
   * currently active, granted catalog without executing plugin code.
   *
   * Time Complexity: O(T).
   * Space Complexity: O(1).
   *
   * @param selectionId Persisted plugin theme selection identifier.
   * @returns Resolution status and matching entry when active.
   */
  resolveSelection(
    selectionId: string | undefined,
  ): PluginThemeSelectionResolution {
    if (selectionId === undefined || selectionId.length === 0) {
      return { status: "none" };
    }
    if (selectionId.length > 256) {
      return { selectionId, status: "invalid" };
    }
    const match = SELECTION_ID_RE.exec(selectionId);
    if (match === null) {
      return { selectionId, status: "invalid" };
    }
    const pluginId = match[1];
    const themeId = match[2];
    if (pluginId === undefined || themeId === undefined) {
      return { selectionId, status: "invalid" };
    }
    const entry = this.getActiveTheme(pluginId, themeId);
    if (entry === undefined) {
      return { selectionId, status: "missing" };
    }
    return { selectionId, status: "active", entry };
  }
}

/**
 * Factory creating a host `PluginThemeRegistry` for an active lifecycle manager.
 *
 * @param options Manager reference used for catalog reads.
 * @returns Configured `PluginThemeRegistry`.
 */
export function createPluginThemeRegistry(
  options: PluginThemeRegistryOptions,
): PluginThemeRegistry {
  return new PluginThemeRegistry(options);
}
