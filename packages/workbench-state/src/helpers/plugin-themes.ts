import {
  compilePluginThemeToHostVariables,
  resolvePluginThemeMode,
  resolvePluginThemeSelection,
  type PluginThemeSelectionResolution,
} from "@kveria/plugin-sdk";
import type { ThemeMode } from "@kveria/core";
import type { ActivePluginThemeEntryUi } from "../types.ts";

/** Compiled renderer-ready plugin theme selection application payload. */
export interface ResolvedActivePluginTheme {
  /** Canonical persisted selection id. */
  readonly selectionId: string;
  /** Resolved concrete appearance mode. */
  readonly mode: "light" | "dark";
  /** Active validated theme entry. */
  readonly entry: ActivePluginThemeEntryUi;
  /** Safe host CSS custom property overrides keyed by allowlisted `--*` names. */
  readonly variables: Readonly<Record<string, string>>;
}

/** Resolution result combining active theme availability and fallback state. */
export interface ActivePluginThemeState {
  /** Resolution status (`none`, `active`, `missing`, or `invalid`). */
  readonly status: "none" | "active" | "missing" | "invalid";
  /** Persisted selection id when present. */
  readonly selectionId?: string;
  /** Matching active entry when `status === "active"`. */
  readonly entry?: ActivePluginThemeEntryUi;
  /** `true` when a persisted plugin selection must fall back to a built-in theme. */
  readonly fallback: boolean;
}

/**
 * Resolves a persisted Profile plugin theme selection against the active
 * granted plugin theme entries exposed by the host bridge.
 *
 * Time Complexity: O(E * T), where E is active theme entries.
 * Space Complexity: O(1).
 *
 * @param selectionId Persisted `appearance.themeId` plugin selection value.
 * @param entries Active plugin theme entries from `activePluginContributions.themes`.
 * @returns Resolution status and `fallback` flag for visible warning UI.
 */
export function resolveActivePluginThemeState(
  selectionId: string | undefined,
  entries: readonly ActivePluginThemeEntryUi[] | undefined,
): ActivePluginThemeState {
  const resolution: PluginThemeSelectionResolution<ActivePluginThemeEntryUi> =
    resolvePluginThemeSelection(selectionId, entries);
  return {
    status: resolution.status,
    ...(resolution.selectionId !== undefined
      ? { selectionId: resolution.selectionId }
      : {}),
    ...(resolution.entry !== undefined ? { entry: resolution.entry } : {}),
    fallback:
      resolution.status === "missing" || resolution.status === "invalid",
  };
}

/**
 * Compiles the active plugin theme selection into host CSS custom properties
 * using the concrete light/dark mode and reduced-motion posture.
 *
 * Time Complexity: O(T), where T is the fixed semantic token count.
 * Space Complexity: O(T).
 *
 * @param selectionId Persisted plugin theme selection id.
 * @param entries Active granted plugin theme entries.
 * @param baseTheme Built-in fallback theme mode for `appearance: "both"`.
 * @param options Reduced-motion and system color-scheme hints.
 * @returns Compiled renderer payload, or `undefined` when selection is inactive.
 */
export function compileActivePluginTheme(
  selectionId: string | undefined,
  entries: readonly ActivePluginThemeEntryUi[] | undefined,
  baseTheme: ThemeMode,
  options: {
    readonly reducedMotion?: boolean;
    readonly prefersDark?: boolean;
  } = {},
): ResolvedActivePluginTheme | undefined {
  const state = resolveActivePluginThemeState(selectionId, entries);
  if (
    state.status !== "active" ||
    state.entry === undefined ||
    selectionId === undefined
  ) {
    return undefined;
  }
  const mode = resolvePluginThemeMode(
    state.entry.theme,
    baseTheme,
    options.prefersDark === true,
  );
  try {
    const variables = compilePluginThemeToHostVariables(state.entry.theme, {
      mode,
      ...(options.reducedMotion !== undefined
        ? { reducedMotion: options.reducedMotion }
        : {}),
    });
    return { selectionId, mode, entry: state.entry, variables };
  } catch {
    return undefined;
  }
}
