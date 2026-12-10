import { SUPPORTED_LOCALES, type LocaleId } from "../i18n/index.ts";

/** Supported appearance modes in user profiles. */
export type ThemeMode = "system" | "light" | "dark";

/** Supported Material 3 accent color seeds for desktop theming. */
export type AccentSeedId =
  "indigo" | "blue" | "teal" | "emerald" | "rose" | "amber" | "slate";

/** Supported workbench interface layout density modes. */
export type InterfaceDensity = "comfortable" | "compact";

/** Supported readable prose line-width presets in the Markdown editor. */
export type LineWidthMode = "narrow" | "medium" | "wide";

/** Supported component corner radius profiles. */
export type CornerStyle = "sharp" | "m3" | "pill";

/** Supported workbench animation / transition speed presets. */
export type MotionSpeedMode = "snappy" | "standard" | "slow" | "reduced";

/** Supported default editor view modes when opening a Markdown note. */
export type EditorDefaultViewMode = "live-preview" | "source" | "reading";

/** Supported modifier key for Hyprland-style workspace pointer gestures. */
export type ProfileWorkspaceModKey = "Alt" | "Meta";

/** Workspace window-manager gesture and docking preferences stored in a profile. */
export interface WorkspaceWmConfig {
  readonly modKey: ProfileWorkspaceModKey;
  readonly enableDragToDock: boolean;
}

/** Typography, layout density, and accent customization stored in a user profile. */
export interface ProfileAppearanceConfig {
  readonly accentSeed: AccentSeedId;
  readonly uiFontFamily: string;
  readonly uiFontSizePx: number;
  readonly editorFontFamily: string;
  readonly editorFontSizePx: number;
  readonly editorLineHeight: number;
  readonly monoFontFamily: string;
  readonly monoFontSizePx: number;
  readonly readableLineWidth: LineWidthMode;
  readonly density: InterfaceDensity;
  readonly cornerStyle?: CornerStyle;
  readonly motionSpeed?: MotionSpeedMode;
}

/** Markdown editor interaction and view defaults stored in a user profile. */
export interface ProfileEditorBehaviorConfig {
  readonly autoSave: boolean;
  readonly spellcheck: boolean;
  readonly showLineNumbers: boolean;
  readonly showInlineTitle: boolean;
  readonly tabSize: number;
  readonly autoPairBrackets: boolean;
  readonly defaultViewMode: EditorDefaultViewMode;
}

/** Baseline Material 3 appearance defaults applied to new or legacy profiles. */
export const DEFAULT_PROFILE_APPEARANCE: ProfileAppearanceConfig = {
  accentSeed: "indigo",
  uiFontFamily: "Inter, system-ui, -apple-system, sans-serif",
  uiFontSizePx: 14,
  editorFontFamily: "Inter, system-ui, -apple-system, sans-serif",
  editorFontSizePx: 15,
  editorLineHeight: 1.65,
  monoFontFamily: "JetBrains Mono, ui-monospace, monospace",
  monoFontSizePx: 13,
  readableLineWidth: "medium",
  density: "comfortable",
  cornerStyle: "m3",
  motionSpeed: "standard",
};

/** Baseline editor behavior defaults applied to new or legacy profiles. */
export const DEFAULT_PROFILE_EDITOR_BEHAVIOR: ProfileEditorBehaviorConfig = {
  autoSave: true,
  spellcheck: false,
  showLineNumbers: false,
  showInlineTitle: true,
  tabSize: 2,
  autoPairBrackets: true,
  defaultViewMode: "live-preview",
};

/** Baseline workspace window-manager defaults applied to new or legacy profiles. */
export const DEFAULT_WORKSPACE_WM_CONFIG: WorkspaceWmConfig = {
  modKey: "Alt",
  enableDragToDock: true,
};

/** External directory reference aggregated into a Vault without file duplication. */
export interface SourceRef {
  readonly id: string;
  readonly label: string;
  readonly rootUri: string;
  readonly includeGlobs: readonly string[];
  readonly excludeGlobs: readonly string[];
}

/** Centralized Vault manifest (`*.vault.jsonc`) descriptor. */
export interface VaultManifest {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly relocationHint: "prompt" | "update-manifest";
  readonly sources: readonly SourceRef[];
  readonly kvcsCommitHorizon?: number;
}

/** Default LLM provider descriptor stored inside a user profile. */
export interface LlmProviderBinding {
  readonly id: string;
  readonly kind: "builtin" | "plugin";
  readonly modelId: string;
  readonly endpointUrl: string;
  readonly credentialKeyRef: string;
}

/** User profile document persisted under `$KVERIA_CONFIG_PATH/profiles/<id>/profile.json`. */
export interface ProfileConfig {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly vimPreviewEnabled: boolean;
  readonly recentVaultIds: readonly string[];
  readonly activeProviderId?: string;
  readonly providers: readonly LlmProviderBinding[];
  readonly keymapOverrides: Readonly<Record<string, string>>;
  readonly appearance?: ProfileAppearanceConfig;
  readonly editorBehavior?: ProfileEditorBehaviorConfig;
  readonly workspaceWm?: WorkspaceWmConfig;
  readonly hardwareAcceleration?: boolean;
  readonly airGapped?: boolean;
}

/** Validation outcome for a `VaultManifest` payload. */
export interface VaultValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

/** Input options accepted when creating a new default profile. */
export interface CreateDefaultProfileOptions {
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly createdAt?: string;
}

const VALID_ACCENT_SEEDS: ReadonlySet<string> = new Set([
  "indigo",
  "blue",
  "teal",
  "emerald",
  "rose",
  "amber",
  "slate",
]);
const VALID_INTERFACE_DENSITIES: ReadonlySet<string> = new Set([
  "comfortable",
  "compact",
]);
const VALID_LINE_WIDTHS: ReadonlySet<string> = new Set([
  "narrow",
  "medium",
  "wide",
]);
const VALID_CORNER_STYLES: ReadonlySet<string> = new Set([
  "sharp",
  "m3",
  "pill",
]);
const VALID_MOTION_SPEEDS: ReadonlySet<string> = new Set([
  "snappy",
  "standard",
  "slow",
  "reduced",
]);
const VALID_VIEW_MODES: ReadonlySet<string> = new Set([
  "live-preview",
  "source",
  "reading",
]);
const VALID_THEME_MODES: ReadonlySet<string> = new Set([
  "system",
  "light",
  "dark",
]);
const VALID_WORKSPACE_MOD_KEYS: ReadonlySet<string> = new Set(["Alt", "Meta"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.includes("\0") ? trimmed : fallback;
}

function pickBoundedNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  integerOnly = false,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  if (integerOnly && !Number.isInteger(value)) {
    return fallback;
  }
  return value >= min && value <= max ? value : fallback;
}

function normalizeAppearanceConfig(raw: unknown): ProfileAppearanceConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  const cornerCandidate = rec.cornerStyle;
  const cornerStyle: CornerStyle =
    typeof cornerCandidate === "string" &&
    VALID_CORNER_STYLES.has(cornerCandidate)
      ? (cornerCandidate as CornerStyle)
      : (DEFAULT_PROFILE_APPEARANCE.cornerStyle ?? "m3");
  const motionCandidate = rec.motionSpeed;
  const motionSpeed: MotionSpeedMode =
    typeof motionCandidate === "string" &&
    VALID_MOTION_SPEEDS.has(motionCandidate)
      ? (motionCandidate as MotionSpeedMode)
      : (DEFAULT_PROFILE_APPEARANCE.motionSpeed ?? "standard");

  return {
    accentSeed:
      typeof rec.accentSeed === "string" &&
      VALID_ACCENT_SEEDS.has(rec.accentSeed)
        ? (rec.accentSeed as AccentSeedId)
        : DEFAULT_PROFILE_APPEARANCE.accentSeed,
    uiFontFamily: pickNonEmptyString(
      rec.uiFontFamily,
      DEFAULT_PROFILE_APPEARANCE.uiFontFamily,
    ),
    uiFontSizePx: pickBoundedNumber(
      rec.uiFontSizePx,
      10,
      32,
      DEFAULT_PROFILE_APPEARANCE.uiFontSizePx,
    ),
    editorFontFamily: pickNonEmptyString(
      rec.editorFontFamily,
      DEFAULT_PROFILE_APPEARANCE.editorFontFamily,
    ),
    editorFontSizePx: pickBoundedNumber(
      rec.editorFontSizePx,
      10,
      36,
      DEFAULT_PROFILE_APPEARANCE.editorFontSizePx,
    ),
    editorLineHeight: pickBoundedNumber(
      rec.editorLineHeight,
      1.0,
      3.0,
      DEFAULT_PROFILE_APPEARANCE.editorLineHeight,
    ),
    monoFontFamily: pickNonEmptyString(
      rec.monoFontFamily,
      DEFAULT_PROFILE_APPEARANCE.monoFontFamily,
    ),
    monoFontSizePx: pickBoundedNumber(
      rec.monoFontSizePx,
      10,
      32,
      DEFAULT_PROFILE_APPEARANCE.monoFontSizePx,
    ),
    readableLineWidth:
      typeof rec.readableLineWidth === "string" &&
      VALID_LINE_WIDTHS.has(rec.readableLineWidth)
        ? (rec.readableLineWidth as LineWidthMode)
        : DEFAULT_PROFILE_APPEARANCE.readableLineWidth,
    density:
      typeof rec.density === "string" &&
      VALID_INTERFACE_DENSITIES.has(rec.density)
        ? (rec.density as InterfaceDensity)
        : DEFAULT_PROFILE_APPEARANCE.density,
    cornerStyle,
    motionSpeed,
  };
}

function normalizeEditorBehaviorConfig(
  raw: unknown,
): ProfileEditorBehaviorConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    autoSave:
      typeof rec.autoSave === "boolean"
        ? rec.autoSave
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.autoSave,
    spellcheck:
      typeof rec.spellcheck === "boolean"
        ? rec.spellcheck
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.spellcheck,
    showLineNumbers:
      typeof rec.showLineNumbers === "boolean"
        ? rec.showLineNumbers
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.showLineNumbers,
    showInlineTitle:
      typeof rec.showInlineTitle === "boolean"
        ? rec.showInlineTitle
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.showInlineTitle,
    tabSize: pickBoundedNumber(
      rec.tabSize,
      1,
      8,
      DEFAULT_PROFILE_EDITOR_BEHAVIOR.tabSize,
      true,
    ),
    autoPairBrackets:
      typeof rec.autoPairBrackets === "boolean"
        ? rec.autoPairBrackets
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.autoPairBrackets,
    defaultViewMode:
      typeof rec.defaultViewMode === "string" &&
      VALID_VIEW_MODES.has(rec.defaultViewMode)
        ? (rec.defaultViewMode as EditorDefaultViewMode)
        : DEFAULT_PROFILE_EDITOR_BEHAVIOR.defaultViewMode,
  };
}

function normalizeWorkspaceWmConfig(raw: unknown): WorkspaceWmConfig {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    modKey:
      typeof rec.modKey === "string" && VALID_WORKSPACE_MOD_KEYS.has(rec.modKey)
        ? (rec.modKey as ProfileWorkspaceModKey)
        : DEFAULT_WORKSPACE_WM_CONFIG.modKey,
    enableDragToDock:
      typeof rec.enableDragToDock === "boolean"
        ? rec.enableDragToDock
        : DEFAULT_WORKSPACE_WM_CONFIG.enableDragToDock,
  };
}

/**
 * Normalizes a parsed or partial `ProfileConfig` object, backfilling default
 * appearance, editor behavior, hardware acceleration, and air-gap flags for
 * backward-compatible profile loading.
 *
 * @param raw Raw parsed or partial profile payload.
 * @returns Normalized `ProfileConfig` with all optional customization sections populated.
 * @throws {Error} If `raw` is not a plain object.
 */
export function normalizeProfileConfig(raw: unknown): ProfileConfig {
  if (!isPlainRecord(raw)) {
    throw new Error("Profile configuration must be a JSON object.");
  }

  const locale: LocaleId =
    typeof raw.locale === "string" &&
    (SUPPORTED_LOCALES as readonly string[]).includes(raw.locale)
      ? (raw.locale as LocaleId)
      : "en";
  const theme: ThemeMode =
    typeof raw.theme === "string" && VALID_THEME_MODES.has(raw.theme)
      ? (raw.theme as ThemeMode)
      : "system";
  const id = pickNonEmptyString(raw.id, "default");

  const recentVaultIds: string[] = Array.isArray(raw.recentVaultIds)
    ? raw.recentVaultIds
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0 && !item.includes("\0"))
    : [];

  const providers: LlmProviderBinding[] = Array.isArray(raw.providers)
    ? (raw.providers.filter((entry) =>
        isPlainRecord(entry),
      ) as unknown as LlmProviderBinding[])
    : [];

  const keymapOverrides: Record<string, string> = {};
  if (isPlainRecord(raw.keymapOverrides)) {
    for (const [cmd, chord] of Object.entries(raw.keymapOverrides)) {
      if (
        cmd !== "__proto__" &&
        cmd !== "constructor" &&
        cmd !== "prototype" &&
        typeof chord === "string" &&
        chord.trim().length > 0 &&
        !chord.includes("\0")
      ) {
        keymapOverrides[cmd] = chord.trim();
      }
    }
  }

  const activeProviderId =
    typeof raw.activeProviderId === "string" &&
    raw.activeProviderId.trim().length > 0
      ? raw.activeProviderId.trim()
      : undefined;

  return {
    schemaVersion: 1,
    id,
    locale,
    theme,
    vimPreviewEnabled:
      typeof raw.vimPreviewEnabled === "boolean"
        ? raw.vimPreviewEnabled
        : false,
    recentVaultIds,
    ...(activeProviderId !== undefined ? { activeProviderId } : {}),
    providers,
    keymapOverrides,
    appearance: normalizeAppearanceConfig(raw.appearance),
    editorBehavior: normalizeEditorBehaviorConfig(raw.editorBehavior),
    workspaceWm: normalizeWorkspaceWmConfig(raw.workspaceWm),
    hardwareAcceleration:
      typeof raw.hardwareAcceleration === "boolean"
        ? raw.hardwareAcceleration
        : true,
    airGapped: typeof raw.airGapped === "boolean" ? raw.airGapped : false,
  };
}

/**
 * Builds the zero-config Default Profile created only after onboarding completes.
 * Contains no hardcoded host filesystem paths or API credentials.
 *
 * @param options Initial language and theme selected by the user.
 * @returns Validated `ProfileConfig` ready to persist under `profiles/default/`.
 */
export function createDefaultProfile(
  options: CreateDefaultProfileOptions,
): ProfileConfig {
  return {
    schemaVersion: 1,
    id: "default",
    locale: options.locale,
    theme: options.theme,
    vimPreviewEnabled: false,
    recentVaultIds: [],
    providers: [],
    keymapOverrides: {},
    appearance: { ...DEFAULT_PROFILE_APPEARANCE },
    editorBehavior: { ...DEFAULT_PROFILE_EDITOR_BEHAVIOR },
    workspaceWm: { ...DEFAULT_WORKSPACE_WM_CONFIG },
    hardwareAcceleration: true,
    airGapped: false,
  };
}

/**
 * Generates an optional starter Vault manifest after onboarding completes.
 *
 * @param name Human-friendly display name for the Vault.
 * @param rootUri Parameterized root URI or environment-backed reference (`$KVERIA_VAULT_PATH/quickstart`).
 * @param createdAt Optional ISO-8601 timestamp override for deterministic testing.
 * @returns Initialized `VaultManifest` referencing text and markdown sources.
 * @throws {Error} If `name` or `rootUri` is empty.
 */
export function createQuickstartVaultManifest(
  name: string,
  rootUri: string,
  createdAt = new Date().toISOString(),
): VaultManifest {
  const cleanName = name.trim();
  const cleanUri = rootUri.trim();
  if (cleanName.length === 0 || cleanUri.length === 0) {
    throw new Error("Vault name and rootUri must be non-empty.");
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return {
    schemaVersion: 1,
    id: slug.length > 0 ? slug : "quickstart-vault",
    name: cleanName,
    createdAt,
    relocationHint: "prompt",
    sources: [
      {
        id: "primary-notes",
        label: "Notes",
        rootUri: cleanUri,
        includeGlobs: ["**/*.md", "**/*.txt"],
        excludeGlobs: ["**/.git/**", "**/node_modules/**"],
      },
    ],
  };
}

/**
 * Validates the structural invariants of a `VaultManifest` object.
 * Ensures schema version, identifiers, and non-empty source URI references.
 *
 * @param input Parsed manifest object to verify.
 * @returns Validation result enumerating all schema violations.
 */
export function validateVaultManifest(
  input: VaultManifest,
): VaultValidationResult {
  const errors: string[] = [];
  if (input.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: ${String(input.schemaVersion)}`);
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(input.id)) {
    errors.push(`Invalid Vault id: ${input.id}`);
  }
  if (input.name.trim().length === 0) {
    errors.push("Vault name must be non-empty.");
  }
  if (input.sources.length === 0) {
    errors.push("Vault manifest must declare at least one SourceRef.");
  }
  const seenSourceIds = new Set<string>();
  for (const src of input.sources) {
    if (src.id.trim().length === 0) {
      errors.push("SourceRef id must be non-empty.");
    } else if (seenSourceIds.has(src.id)) {
      errors.push(`Duplicate SourceRef id: ${src.id}`);
    } else {
      seenSourceIds.add(src.id);
    }
    if (src.rootUri.trim().length === 0) {
      errors.push(`SourceRef ${src.id} must define rootUri.`);
    }
  }
  if (
    input.kvcsCommitHorizon !== undefined &&
    (!Number.isInteger(input.kvcsCommitHorizon) || input.kvcsCommitHorizon < 0)
  ) {
    errors.push("kvcsCommitHorizon must be a non-negative integer.");
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}
