import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  DEFAULT_PROFILE_AVATAR,
  DEFAULT_WORKSPACE_WM_CONFIG,
  detectKeybindingConflicts,
  normalizeChord,
  resolveCanvasSurfaceConfig,
  resolveGraphCanvasConfig,
  resolveKeybindings,
  type CanvasSurfaceConfigPatch,
  type CornerStyle,
  type GraphCanvasConfigPatch,
  type GraphPluginDefaults,
  type EditorDefaultViewMode,
  type FindUnusedVaultAttachmentsResult,
  type InterfaceDensity,
  type LineWidthMode,
  type LlmProviderBinding,
  type LocaleId,
  type MotionSpeedMode,
  type PresetAccentSeedId,
  type ProfileAppearanceConfig,
  type ProfileAvatarConfig,
  type ProfileEditorBehaviorConfig,
  type ProfileWorkspaceModKey,
  type ThemeMode,
  type VaultAttachmentStorageMode,
  type VaultLinkUpdatePolicy,
  type VaultNewFilePlacement,
  type WorkspaceWmConfig,
} from "@kveria/core";
import {
  AccentColorPalette,
  EmojiAvatarPicker,
  ProfileAvatarBadge,
} from "./EmojiAvatarPicker.tsx";
import {
  LLM_PROVIDER_PRESETS,
  LLM_PROVIDER_PRESET_CATEGORIES,
  buildProviderPresetDraft,
  classifyProviderEndpointForUi,
  describePluginCapabilityPlainLanguage,
  describePluginProviderVisibility,
  getProviderDisplayLabel,
  getProviderPresetHint,
  getProviderPresetLabel,
  getWorkbenchTranslations,
  resolveActivePluginThemeState,
  validateProviderBindingDraft,
  type ActivePluginContributionsUi,
  type AgentRuntimePreference,
  type CredentialMetadataUi,
  type CredentialStoreRequestUi,
  type GpuStatusSummary,
  type InstalledPluginEntry,
  type LlmProviderPresetCategory,
  type McpStatusResultUi,
  type PluginActivationStatus,
  type PluginFaultStatus,
  type PrivacyCostSettings,
  type ProviderBindingDraft,
  type ProviderDraftField,
  type ProviderValidationErrorCode,
  type SettingsSectionId,
} from "@kveria/workbench-state";
import {
  IconCpu,
  IconEdit,
  IconKeyboard,
  IconNetwork,
  IconPalette,
  IconPlug,
  IconPlus,
  IconShield,
  IconSparkles,
  IconTrash,
} from "./Icons.tsx";
import { GraphCanvasSettingsSection } from "./GraphCanvasSettingsSection.tsx";
import { McpStatusSection } from "./McpStatusSection.tsx";
import { PluginConsentDialog } from "./PluginConsentDialog.tsx";
import { PluginThemePicker } from "./PluginThemePicker.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { getWorkbenchUiBridge } from "./host.ts";

const EMPTY_PROVIDER_DRAFT: ProviderBindingDraft = {
  id: "",
  label: "",
  kind: "builtin",
  modelId: "",
  endpointUrl: "",
  credentialKeyRef: "",
};

function buildSuggestedPluginProviderId(
  pluginId: string,
  providerId: string,
): string {
  const raw = `${pluginId}.${providerId}`
    .replace(/[^a-zA-Z0-9._:-]+/g, "-")
    .replace(/^[^a-zA-Z0-9]+/, "")
    .slice(0, 64);
  return raw.length > 0 ? raw : "plugin-provider";
}

/** Props accepted by `SettingsDialog`. */
export interface SettingsDialogProps {
  readonly open: boolean;
  readonly activeSection: SettingsSectionId;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly appearance: ProfileAppearanceConfig;
  readonly avatar?: ProfileAvatarConfig;
  readonly editorBehavior: ProfileEditorBehaviorConfig;
  readonly vimPreviewEnabled: boolean;
  readonly keymapOverrides: Readonly<Record<string, string>>;
  readonly workspaceWm?: WorkspaceWmConfig;
  readonly hardwareAcceleration: boolean;
  readonly hardwareAccelerationRestartRequired: boolean;
  readonly gpuStatus: GpuStatusSummary | null;
  readonly mcpStatus?: McpStatusResultUi | null;
  readonly mcpStatusLoading?: boolean;
  readonly mcpStatusError?: string | null;
  readonly onRefreshMcpStatus?: () => void;
  readonly privacyCost: PrivacyCostSettings;
  readonly plugins: readonly InstalledPluginEntry[];
  readonly activeContributions?: ActivePluginContributionsUi;
  readonly activeVaultId?: string | null;
  readonly newFilePlacement?: VaultNewFilePlacement;
  readonly defaultTargetSourceId?: string | null;
  readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
  readonly pendingConsentPluginId?: string | null;
  readonly pluginNotice: string | null;
  readonly pluginError: string | null;
  readonly onClose: () => void;
  readonly onSelectSection: (section: SettingsSectionId) => void;
  readonly onSelectLocale: (locale: LocaleId) => void;
  readonly onSelectTheme: (theme: ThemeMode) => void;
  readonly onSelectPluginTheme?: (selectionId: string) => void;
  readonly onUpdateAppearance: (
    patch: Partial<ProfileAppearanceConfig>,
  ) => void;
  /** Optional plugin-contributed Graph defaults merged into effective preview. */
  readonly pluginGraphDefaults?: readonly GraphPluginDefaults[];
  /** Commits a sparse Graph configuration patch. */
  readonly onUpdateGraphConfig?: (patch: GraphCanvasConfigPatch) => void;
  /** Resets Graph overrides to defaults. */
  readonly onResetGraphConfig?: () => void;
  /** Commits a sparse Canvas/Ink configuration patch. */
  readonly onUpdateCanvasConfig?: (patch: CanvasSurfaceConfigPatch) => void;
  /** Resets Canvas/Ink overrides to defaults. */
  readonly onResetCanvasConfig?: () => void;
  readonly onUpdateAvatar?: (avatar: ProfileAvatarConfig) => void;
  readonly onUpdateEditorBehavior: (
    patch: Partial<ProfileEditorBehaviorConfig>,
  ) => void;
  readonly onUpdateVaultSettings?: (patch: {
    readonly newFilePlacement?: VaultNewFilePlacement;
    readonly defaultTargetSourceId?: string;
    readonly linkUpdatePolicy?: VaultLinkUpdatePolicy;
  }) => Promise<boolean> | void;
  readonly onToggleVimPreview: (enabled: boolean) => void;
  readonly onUpdateKeymapOverrides: (
    overrides: Readonly<Record<string, string>>,
  ) => Promise<boolean> | void;
  readonly onUpdateWorkspaceWm?: (patch: Partial<WorkspaceWmConfig>) => void;
  readonly onToggleHardwareAcceleration: (enabled: boolean) => void;
  readonly onRunVaultDoctor: () => void;
  readonly onUpdatePrivacyCost: (patch: Partial<PrivacyCostSettings>) => void;
  readonly providers?: readonly LlmProviderBinding[];
  readonly activeProviderId?: string | null;
  readonly credentialRefs?: readonly CredentialMetadataUi[];
  readonly providerNotice?: string | null;
  readonly providerError?: string | null;
  readonly onSaveProvider?: (
    binding: LlmProviderBinding,
    options?: {
      readonly previousId?: string | null;
      readonly makeActive?: boolean;
    },
  ) => Promise<boolean> | void;
  readonly onRemoveProvider?: (providerId: string) => Promise<boolean> | void;
  readonly onSelectActiveProvider?: (
    providerId: string,
  ) => Promise<boolean> | void;
  readonly onStoreCredential?: (
    input: CredentialStoreRequestUi,
  ) => Promise<boolean> | void;
  readonly onDeleteCredential?: (keyRef: string) => Promise<boolean> | void;
  readonly onClearProviderFeedback?: () => void;
  readonly onTogglePlugin: (pluginId: string) => void;
  readonly onTogglePluginVault?: (
    pluginId: string,
    enabledInVault: boolean,
  ) => void;
  readonly onRetryPlugin?: (pluginId: string) => void;
  readonly onReviewPluginConsent?: (pluginId: string) => void;
  readonly onApprovePluginConsent?: (
    pluginId: string,
    capabilities?: readonly string[],
  ) => void;
  readonly onCancelPluginConsent?: (pluginId: string) => void;
  readonly onImportKvpkg: (bundlePathOrName: string) => void;
  readonly onDismissPluginBanner: () => void;
  readonly attachmentStorageMode?: VaultAttachmentStorageMode;
  readonly compressOversizedImages?: boolean;
  readonly unusedAttachmentsReport?: FindUnusedVaultAttachmentsResult | null;
  readonly unusedAttachmentsScanning?: boolean;
  readonly unusedAttachmentsError?: string | null;
  readonly onUpdateAttachmentSettings?: (patch: {
    readonly attachmentStorageMode?: VaultAttachmentStorageMode;
    readonly compressOversizedImages?: boolean;
  }) => Promise<boolean> | void;
  readonly onFindUnusedAttachments?: () => Promise<FindUnusedVaultAttachmentsResult | null> | void;
}

const UI_FONT_PRESETS: readonly {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}[] = [
  {
    id: "inter",
    label: "Inter Sans",
    value: "Inter, system-ui, -apple-system, sans-serif",
  },
  {
    id: "system",
    label: "System UI",
    value: "ui-sans-serif, system-ui, -apple-system, sans-serif",
  },
  {
    id: "noto-sc",
    label: "Noto Sans SC",
    value: "Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif",
  },
];

const EDITOR_FONT_PRESETS: readonly {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}[] = [
  {
    id: "inter",
    label: "Inter Sans",
    value: "Inter, system-ui, -apple-system, sans-serif",
  },
  {
    id: "serif",
    label: "Georgia Serif",
    value: "Georgia, Noto Serif SC, serif",
  },
  {
    id: "mono",
    label: "JetBrains Mono",
    value: "JetBrains Mono, ui-monospace, monospace",
  },
];

const MONO_FONT_PRESETS: readonly {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}[] = [
  {
    id: "jetbrains",
    label: "JetBrains Mono",
    value: "JetBrains Mono, ui-monospace, monospace",
  },
  {
    id: "fira",
    label: "Fira Code",
    value: "Fira Code, ui-monospace, monospace",
  },
  {
    id: "system",
    label: "System Mono",
    value: "ui-monospace, SFMono-Regular, Menlo, monospace",
  },
];

function getFaultStatusLabel(
  status: PluginFaultStatus,
  locale: LocaleId,
): string {
  const t = getWorkbenchTranslations(locale);
  switch (status) {
    case "healthy":
      return t.settingsPluginFaultHealthy;
    case "degraded":
      return t.settingsPluginFaultDegraded;
    case "disabled":
      return t.settingsPluginFaultDisabled;
  }
}

function resolvePluginActivationStatus(
  plugin: InstalledPluginEntry,
): PluginActivationStatus {
  if (plugin.activationStatus !== undefined) {
    return plugin.activationStatus;
  }
  if (plugin.faultStatus === "degraded") {
    return "error";
  }
  return plugin.enabled ? "active" : "disabled";
}

function getActivationStatusBadgeMeta(
  status: PluginActivationStatus,
  locale: LocaleId,
): { readonly label: string; readonly icon: string } {
  const t = getWorkbenchTranslations(locale);
  switch (status) {
    case "active":
      return { label: t.settingsPluginStatusActive, icon: "●" };
    case "disabled":
      return { label: t.settingsPluginStatusDisabled, icon: "○" };
    case "consent_required":
      return { label: t.settingsPluginStatusConsentRequired, icon: "!" };
    case "escalation_paused":
      return { label: t.settingsPluginStatusEscalationPaused, icon: "⏸" };
    case "error":
      return { label: t.settingsPluginStatusError, icon: "✕" };
  }
}

/**
 * Material Design 3 sidebar-tabbed native modal `<dialog>` housing 7 organized
 * customization & governance sections (Obsidian-style single-pane rendering):
 * 1. Appearance & Fonts
 * 2. Editor & Files
 * 3. Hotkeys (backed by `@kveria/core` conflict detection)
 * 4. Privacy, Cost & AI
 * 5. AI Providers (profile provider bindings, credentials, plugin providers)
 * 6. Plugins (.kvpkg with native Electron picker fallback)
 * 7. Hardware & Diagnostics (live `GpuStatusSummary`, GPU toggle, Vault Doctor)
 *
 * Renders strictly the currently active section in the right-side tabpanel with
 * roving-tabindex keyboard navigation (`ArrowUp`/`ArrowDown`/`Home`/`End`) on
 * the sidebar tablist.
 *
 * @param props Dialog visibility, preferences, plugin list, and callbacks.
 * @returns Native `<dialog>` settings and plugin manager surface.
 */
export function SettingsDialog({
  open,
  activeSection,
  locale,
  theme,
  appearance,
  avatar = DEFAULT_PROFILE_AVATAR,
  editorBehavior,
  vimPreviewEnabled,
  keymapOverrides,
  workspaceWm = DEFAULT_WORKSPACE_WM_CONFIG,
  hardwareAcceleration,
  hardwareAccelerationRestartRequired,
  gpuStatus,
  mcpStatus = null,
  mcpStatusLoading = false,
  mcpStatusError = null,
  onRefreshMcpStatus,
  privacyCost,
  plugins,
  activeContributions,
  activeVaultId = null,
  newFilePlacement = "active-folder",
  defaultTargetSourceId = null,
  linkUpdatePolicy = "always",
  pendingConsentPluginId = null,
  pluginNotice,
  pluginError,
  onClose,
  onSelectSection,
  onSelectLocale,
  onSelectTheme,
  onSelectPluginTheme,
  onUpdateAppearance,
  pluginGraphDefaults,
  onUpdateGraphConfig,
  onResetGraphConfig,
  onUpdateCanvasConfig,
  onResetCanvasConfig,
  onUpdateAvatar,
  onUpdateEditorBehavior,
  onUpdateVaultSettings,
  onToggleVimPreview,
  onUpdateKeymapOverrides,
  onUpdateWorkspaceWm,
  onToggleHardwareAcceleration,
  onRunVaultDoctor,
  onUpdatePrivacyCost,
  providers = [],
  activeProviderId = null,
  credentialRefs = [],
  providerNotice = null,
  providerError = null,
  onSaveProvider,
  onRemoveProvider,
  onSelectActiveProvider,
  onStoreCredential,
  onDeleteCredential,
  onClearProviderFeedback,
  onTogglePlugin,
  onTogglePluginVault,
  onRetryPlugin,
  onReviewPluginConsent,
  onApprovePluginConsent,
  onCancelPluginConsent,
  onImportKvpkg,
  onDismissPluginBanner,
  attachmentStorageMode = "relative-assets",
  compressOversizedImages = false,
  unusedAttachmentsReport = null,
  unusedAttachmentsScanning = false,
  unusedAttachmentsError = null,
  onUpdateAttachmentSettings,
  onFindUnusedAttachments,
}: SettingsDialogProps) {
  const pluginThemeEntries = activeContributions?.themes ?? [];
  const pluginThemeState = resolveActivePluginThemeState(
    appearance.themeId,
    pluginThemeEntries,
  );
  const t = getWorkbenchTranslations(locale);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const contentPaneRef = useRef<HTMLDivElement | null>(null);
  const navTabRefs = useRef<
    Partial<Record<SettingsSectionId, HTMLButtonElement | null>>
  >({});

  const titleId = useId();
  const panelId = useId();
  const localeSelectId = useId();
  const uiFontPresetId = useId();
  const uiFontCustomId = useId();
  const uiFontSizeId = useId();
  const editorFontPresetId = useId();
  const editorFontCustomId = useId();
  const editorFontSizeId = useId();
  const editorLineHeightId = useId();
  const editorWidthId = useId();
  const monoFontPresetId = useId();
  const monoFontCustomId = useId();
  const monoFontSizeId = useId();
  const densitySelectId = useId();
  const cornerStyleSelectId = useId();
  const motionSpeedSelectId = useId();
  const defaultViewModeId = useId();
  const autoSaveSwitchId = useId();
  const inlineTitleSwitchId = useId();
  const lineNumbersSwitchId = useId();
  const autoPairSwitchId = useId();
  const spellcheckSwitchId = useId();
  const vimSwitchId = useId();
  const attachmentModeSelectId = useId();
  const linkUpdatePolicySelectId = useId();
  const compressImagesSwitchId = useId();
  const airGapLabelId = useId();
  const airGapSwitchId = useId();
  const confirmUsdId = useId();
  const turnCapUsdId = useId();
  const runtimeSelectId = useId();
  const activeProviderSelectId = useId();
  const providerPresetSelectId = useId();
  const providerPresetHintId = useId();
  const providerIdInputId = useId();
  const providerLabelInputId = useId();
  const providerKindSelectId = useId();
  const providerEndpointInputId = useId();
  const providerModelInputId = useId();
  const providerCredentialRefInputId = useId();
  const providerSecretInputId = useId();
  const kvpkgInputId = useId();
  const kvpkgPickerId = useId();
  const hardwareSwitchId = useId();
  const wmModKeySelectId = useId();
  const wmDragToDockSwitchId = useId();

  const [kvpkgPathInput, setKvpkgPathInput] = useState("");
  const [providerFormOpen, setProviderFormOpen] = useState(false);
  const [providerEditingId, setProviderEditingId] = useState<string | null>(
    null,
  );
  const [providerPresetId, setProviderPresetId] = useState<string>("");
  const [providerForm, setProviderForm] =
    useState<ProviderBindingDraft>(EMPTY_PROVIDER_DRAFT);
  const [providerFieldErrors, setProviderFieldErrors] = useState<
    Partial<Record<ProviderDraftField, ProviderValidationErrorCode>>
  >({});
  const [providerLocalError, setProviderLocalError] = useState<string | null>(
    null,
  );
  const providerSecretInputRef = useRef<HTMLInputElement | null>(null);
  const [hotkeyDrafts, setHotkeyDrafts] = useState<Record<string, string>>({});
  const [hotkeyFormatError, setHotkeyFormatError] = useState<string | null>(
    null,
  );

  const resetProviderForm = useCallback((): void => {
    setProviderEditingId(null);
    setProviderPresetId("");
    setProviderForm(EMPTY_PROVIDER_DRAFT);
    setProviderFieldErrors({});
    setProviderLocalError(null);
    setProviderFormOpen(false);
    if (providerSecretInputRef.current !== null) {
      providerSecretInputRef.current.value = "";
    }
  }, []);

  useEffect(() => {
    if (!open || activeSection !== "providers") {
      resetProviderForm();
    }
  }, [open, activeSection, resetProviderForm]);

  useEffect(() => {
    const el = dialogRef.current;
    if (el === null || typeof window === "undefined") {
      return;
    }
    if (open) {
      if (
        el.open &&
        typeof el.matches === "function" &&
        !el.matches(":modal")
      ) {
        el.close();
      }
      if (!el.open) {
        if (typeof el.showModal === "function") {
          el.showModal();
        } else {
          el.setAttribute("open", "");
        }
      }
    } else if (el.open) {
      if (typeof el.close === "function") {
        el.close();
      } else {
        el.removeAttribute("open");
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open || contentPaneRef.current === null) {
      return;
    }
    contentPaneRef.current.scrollTop = 0;
  }, [open, activeSection]);

  const resolvedBindings = useMemo(() => {
    try {
      return resolveKeybindings(keymapOverrides);
    } catch {
      return resolveKeybindings({});
    }
  }, [keymapOverrides]);

  const keybindingConflicts = useMemo(
    () => detectKeybindingConflicts(resolvedBindings),
    [resolvedBindings],
  );

  const handleKvpkgSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onImportKvpkg(kvpkgPathInput);
    setKvpkgPathInput("");
  };

  const handleNativeKvpkgBrowse = async (): Promise<void> => {
    const bridge = getWorkbenchUiBridge();
    if (bridge?.openDialogPath === undefined) {
      return;
    }
    try {
      const picked = await bridge.openDialogPath({ mode: "open-kvpkg" });
      if (!picked.canceled && picked.filePaths[0] !== undefined) {
        onImportKvpkg(picked.filePaths[0]);
      }
    } catch {
      // Fall back quietly; user can still use manual text input or file input.
    }
  };

  const handleHotkeyCommit = (commandId: string, rawChord: string): void => {
    const clearDraftForCommand = (): void => {
      setHotkeyDrafts((prev) => {
        if (!(commandId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[commandId];
        return next;
      });
    };
    const trimmed = rawChord.trim();
    if (trimmed.length === 0) {
      const nextOverrides = { ...keymapOverrides };
      delete nextOverrides[commandId];
      setHotkeyFormatError(null);
      clearDraftForCommand();
      void onUpdateKeymapOverrides(nextOverrides);
      return;
    }
    try {
      const canonical = normalizeChord(trimmed);
      setHotkeyFormatError(null);
      clearDraftForCommand();
      const nextOverrides = {
        ...keymapOverrides,
        [commandId]: canonical,
      };
      void onUpdateKeymapOverrides(nextOverrides);
    } catch (err: unknown) {
      setHotkeyFormatError(
        err instanceof Error ? err.message : String(rawChord),
      );
    }
  };

  const resolvedGraphConfig = useMemo(
    () =>
      resolveGraphCanvasConfig({
        user: appearance.graph,
        ...(pluginGraphDefaults !== undefined
          ? { pluginDefaults: pluginGraphDefaults }
          : {}),
      }),
    [appearance.graph, pluginGraphDefaults],
  );
  const resolvedCanvasConfig = useMemo(
    () => resolveCanvasSurfaceConfig({ user: appearance.canvas }),
    [appearance.canvas],
  );

  const accentLabels: Readonly<Record<PresetAccentSeedId, string>> = {
    indigo: t.settingsAccentIndigo,
    blue: t.settingsAccentBlue,
    teal: t.settingsAccentTeal,
    emerald: t.settingsAccentEmerald,
    rose: t.settingsAccentRose,
    amber: t.settingsAccentAmber,
    slate: t.settingsAccentSlate,
  };

  const navItems: readonly {
    readonly id: SettingsSectionId;
    readonly label: string;
    readonly icon: typeof IconPalette;
  }[] = [
    { id: "appearance", label: t.settingsNavAppearance, icon: IconPalette },
    { id: "graph", label: t.settingsNavGraph, icon: IconNetwork },
    { id: "editor", label: t.settingsNavEditor, icon: IconEdit },
    { id: "hotkeys", label: t.settingsNavHotkeys, icon: IconKeyboard },
    { id: "privacy", label: t.settingsNavPrivacy, icon: IconShield },
    { id: "providers", label: t.settingsNavProviders, icon: IconSparkles },
    { id: "plugins", label: t.settingsNavPlugins, icon: IconPlug },
    { id: "hardware", label: t.settingsNavHardware, icon: IconCpu },
  ];

  const handleNavKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIdx: number;
    if (event.key === "ArrowDown") {
      nextIdx = (index + 1) % navItems.length;
    } else if (event.key === "ArrowUp") {
      nextIdx = (index - 1 + navItems.length) % navItems.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = navItems.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextItem = navItems[nextIdx];
    if (nextItem !== undefined) {
      onSelectSection(nextItem.id);
      navTabRefs.current[nextItem.id]?.focus();
    }
  };

  const ssrOpenProp =
    typeof window === "undefined" && open ? { open: true } : {};

  const renderBooleanSwitch = (
    id: string,
    label: string,
    checked: boolean,
    onToggle: (next: boolean) => void,
    testId?: string,
  ) => (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        {...(testId !== undefined ? { "data-testid": testId } : {})}
        onClick={() => onToggle(!checked)}
        className="min-h-7 min-w-12 rounded-full border px-3 py-1 text-xs font-semibold"
        style={{
          backgroundColor: checked
            ? "var(--accent-primary)"
            : "var(--surface-elevated)",
          borderColor: checked
            ? "var(--accent-primary)"
            : "var(--border-subtle)",
          color: checked ? "var(--md-on-primary)" : "var(--text-primary)",
        }}
      >
        {checked ? t.settingsStateOn : t.settingsStateOff}
      </button>
    </div>
  );

  const providerErrorMessage = (code: ProviderValidationErrorCode): string => {
    switch (code) {
      case "id_required":
        return t.settingsProviderErrorIdRequired;
      case "id_invalid":
        return t.settingsProviderErrorInvalidId;
      case "id_duplicate":
        return t.settingsProviderErrorDuplicateId;
      case "model_required":
        return t.settingsProviderErrorModelRequired;
      case "endpoint_required":
        return t.settingsProviderErrorEndpointRequired;
      case "invalid_url":
        return t.settingsProviderErrorInvalidUrl;
      case "unsupported_scheme":
        return t.settingsProviderErrorUnsupportedScheme;
      case "embedded_credentials":
        return t.settingsProviderErrorEmbeddedCredentials;
      case "credential_ref_invalid":
        return t.settingsProviderErrorCredentialRefInvalid;
      case "air_gap_blocked":
        return t.settingsProviderErrorAirGapBlocked;
    }
  };

  const providerTierLabel = (endpointUrl: string): string => {
    const tier = classifyProviderEndpointForUi(endpointUrl);
    switch (tier) {
      case "local":
        return t.settingsProviderTierLocal;
      case "intranet":
        return t.settingsProviderTierIntranet;
      case "cloud":
        return t.settingsProviderTierCloud;
      default:
        return t.settingsProviderTierInvalid;
    }
  };

  const providerPresetCategoryLabel = (
    category: LlmProviderPresetCategory,
  ): string => {
    switch (category) {
      case "popular":
        return t.settingsProviderPresetCategoryPopular;
      case "gateway":
        return t.settingsProviderPresetCategoryGateway;
      case "china":
        return t.settingsProviderPresetCategoryChina;
      case "local":
        return t.settingsProviderPresetCategoryLocal;
      case "enterprise":
        return t.settingsProviderPresetCategoryEnterprise;
    }
  };

  const selectedProviderPreset = LLM_PROVIDER_PRESETS.find(
    (preset) => preset.id === providerPresetId,
  );

  const handleProviderPresetChange = (presetId: string): void => {
    setProviderPresetId(presetId);
    setProviderFieldErrors({});
    setProviderLocalError(null);
    if (providerSecretInputRef.current !== null) {
      providerSecretInputRef.current.value = "";
    }
    if (presetId.length === 0) {
      setProviderForm(EMPTY_PROVIDER_DRAFT);
      return;
    }
    const preset = LLM_PROVIDER_PRESETS.find((entry) => entry.id === presetId);
    if (preset === undefined) {
      return;
    }
    setProviderForm(buildProviderPresetDraft(preset, providers));
  };

  const openAddProviderForm = (
    prefill?: Partial<ProviderBindingDraft>,
  ): void => {
    onClearProviderFeedback?.();
    setProviderEditingId(null);
    setProviderPresetId("");
    setProviderForm({ ...EMPTY_PROVIDER_DRAFT, ...prefill });
    setProviderFieldErrors({});
    setProviderLocalError(null);
    setProviderFormOpen(true);
    if (providerSecretInputRef.current !== null) {
      providerSecretInputRef.current.value = "";
    }
  };

  const openEditProviderForm = (binding: LlmProviderBinding): void => {
    onClearProviderFeedback?.();
    setProviderEditingId(binding.id);
    setProviderPresetId("");
    setProviderForm({
      id: binding.id,
      label: binding.label ?? "",
      kind: binding.kind,
      modelId: binding.modelId,
      endpointUrl: binding.endpointUrl,
      credentialKeyRef: binding.credentialKeyRef ?? "",
    });
    setProviderFieldErrors({});
    setProviderLocalError(null);
    setProviderFormOpen(true);
    if (providerSecretInputRef.current !== null) {
      providerSecretInputRef.current.value = "";
    }
  };

  const handleStoreCredential = async (): Promise<void> => {
    const keyRef = providerForm.credentialKeyRef.trim();
    const secret = providerSecretInputRef.current?.value ?? "";
    if (keyRef.length === 0) {
      setProviderFieldErrors((prev) => ({
        ...prev,
        credentialKeyRef: "credential_ref_invalid",
      }));
      return;
    }
    if (secret.trim().length === 0) {
      setProviderLocalError(t.settingsProviderErrorSecretRequired);
      return;
    }
    setProviderLocalError(null);
    if (onStoreCredential === undefined) {
      setProviderLocalError(t.settingsProviderErrorKeychainUnavailable);
      return;
    }
    const ok = await onStoreCredential({
      keyRef,
      secret,
      ...(providerForm.id.trim().length > 0
        ? { providerId: providerForm.id.trim() }
        : {}),
      ...(providerForm.label.trim().length > 0
        ? { label: providerForm.label.trim() }
        : {}),
    });
    if (ok !== false) {
      if (providerSecretInputRef.current !== null) {
        providerSecretInputRef.current.value = "";
      }
      setProviderFieldErrors((prev) => {
        const next = { ...prev };
        delete next.credentialKeyRef;
        return next;
      });
    }
  };

  const handleProviderFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    const validation = validateProviderBindingDraft(providerForm, {
      existing: providers,
      editingId: providerEditingId,
      airGapped: privacyCost.airGapped,
    });
    setProviderFieldErrors(validation.errors);
    if (validation.normalized === undefined) {
      return;
    }
    const secret = providerSecretInputRef.current?.value ?? "";
    if (secret.trim().length > 0) {
      if (validation.normalized.credentialKeyRef === undefined) {
        setProviderFieldErrors((prev) => ({
          ...prev,
          credentialKeyRef: "credential_ref_invalid",
        }));
        return;
      }
      if (onStoreCredential === undefined) {
        setProviderLocalError(t.settingsProviderErrorKeychainUnavailable);
        return;
      }
      const stored = await onStoreCredential({
        keyRef: validation.normalized.credentialKeyRef,
        secret,
        providerId: validation.normalized.id,
        ...(validation.normalized.label !== undefined
          ? { label: validation.normalized.label }
          : {}),
      });
      if (stored === false) {
        return;
      }
      if (providerSecretInputRef.current !== null) {
        providerSecretInputRef.current.value = "";
      }
    }
    const saved = await onSaveProvider?.(validation.normalized, {
      previousId: providerEditingId,
      makeActive:
        providerEditingId === null ||
        (activeProviderId !== null && activeProviderId === providerEditingId),
    });
    if (saved === false) {
      return;
    }
    resetProviderForm();
  };

  const effectiveActiveProviderId =
    activeProviderId ?? providers[0]?.id ?? null;
  const pluginProviderVisibility = useMemo(
    () => describePluginProviderVisibility(activeContributions, plugins),
    [activeContributions, plugins],
  );

  const handleRequestClose = (): void => {
    resetProviderForm();
    onClose();
  };

  const hasNativeDialog = getWorkbenchUiBridge()?.openDialogPath !== undefined;
  const pendingConsentPlugin =
    pendingConsentPluginId !== null
      ? (plugins.find((p) => p.id === pendingConsentPluginId) ?? null)
      : null;

  return (
    <>
      <dialog
        ref={dialogRef}
        {...ssrOpenProp}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby={titleId}
        data-testid="kveria-settings-dialog"
        onCancel={(event) => {
          event.preventDefault();
          handleRequestClose();
        }}
        onClose={() => {
          if (open) {
            handleRequestClose();
          }
        }}
        className="kveria-settings-dialog mx-auto my-auto h-[min(42rem,86vh)] w-full max-w-5xl overflow-hidden border p-0"
        style={{
          backgroundColor: "var(--surface-elevated)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        <header
          className="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-4"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h1 id={titleId} className="text-lg font-bold">
            {t.settingsDialogTitle}
          </h1>
          <button
            type="button"
            autoFocus
            onClick={handleRequestClose}
            className="kveria-btn min-h-7 min-w-6 px-3.5 py-1 text-xs font-semibold"
          >
            {t.settingsCloseButton}
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label={t.settingsNavAriaLabel}
            className="shrink-0 border-b p-3 md:w-56 md:border-r md:border-b-0"
            style={{
              backgroundColor: "var(--surface-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label={t.settingsNavAriaLabel}
              className="space-y-1"
            >
              {navItems.map((nav, index) => {
                const Icon = nav.icon;
                const isCurrent = activeSection === nav.id;
                return (
                  <button
                    key={nav.id}
                    id={`kveria-settings-tab-${nav.id}`}
                    ref={(el) => {
                      navTabRefs.current[nav.id] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    aria-controls={panelId}
                    tabIndex={isCurrent ? 0 : -1}
                    data-testid={`kveria-settings-nav-${nav.id}`}
                    data-active={isCurrent ? "true" : "false"}
                    onClick={() => onSelectSection(nav.id)}
                    onKeyDown={(event) => handleNavKeyDown(event, index)}
                    className="kveria-settings-nav-btn"
                  >
                    <Icon size={15} />
                    <span>{nav.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div
            ref={contentPaneRef}
            id={panelId}
            role="tabpanel"
            aria-labelledby={`kveria-settings-tab-${activeSection}`}
            data-testid="kveria-settings-content-pane"
            className="min-h-0 flex-1 overflow-y-auto p-6 text-xs"
          >
            {/* Section 1: Appearance & Fonts */}
            {activeSection === "appearance" && (
              <section
                data-testid="kveria-settings-section-appearance"
                aria-label={t.settingsAppearanceSection}
                className="kveria-card space-y-4 p-4"
              >
                <h2 className="text-sm font-semibold">
                  {t.settingsAppearanceSection}
                </h2>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={localeSelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsLocaleLabel}
                    </label>
                    <select
                      id={localeSelectId}
                      value={locale}
                      onChange={(event) =>
                        onSelectLocale(event.target.value as LocaleId)
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-primary)",
                      }}
                    >
                      <option value="en">English (en)</option>
                      <option value="zh-CN">简体中文 (zh-CN)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-medium">{t.settingsThemeLabel}</div>
                  <ThemePicker
                    locale={locale}
                    selectedTheme={
                      appearance.themeId !== undefined ? null : theme
                    }
                    ariaLabel={t.settingsThemeLabel}
                    testIdPrefix="kveria-theme-option"
                    labels={{
                      system: t.settingsThemeSystem,
                      light: t.settingsThemeLight,
                      dark: t.settingsThemeDark,
                      obsidian: t.settingsThemeObsidian,
                      midnight: t.settingsThemeMidnight,
                      sepia: t.settingsThemeSepia,
                      rose: t.settingsThemeRose,
                      nord: t.settingsThemeNord,
                      "tokyo-night": t.settingsThemeTokyoNight,
                      gruvbox: t.settingsThemeGruvbox,
                      catppuccin: t.settingsThemeCatppuccin,
                      solarized: t.settingsThemeSolarized,
                      everforest: t.settingsThemeEverforest,
                    }}
                    onSelectTheme={onSelectTheme}
                  />
                </div>

                {pluginThemeEntries.length > 0 && (
                  <div
                    className="space-y-2"
                    data-testid="kveria-plugin-themes-section"
                  >
                    <div className="font-medium">
                      {t.settingsPluginThemesLabel}
                    </div>
                    <PluginThemePicker
                      locale={locale}
                      selectedSelectionId={appearance.themeId}
                      entries={pluginThemeEntries}
                      ariaLabel={t.settingsPluginThemesLabel}
                      labels={{
                        sourceFormat: t.settingsPluginThemeSourceFormat,
                        appearanceLight: t.settingsPluginThemeAppearanceLight,
                        appearanceDark: t.settingsPluginThemeAppearanceDark,
                        appearanceBoth: t.settingsPluginThemeAppearanceBoth,
                      }}
                      onSelectPluginTheme={(selectionId) => {
                        if (onSelectPluginTheme !== undefined) {
                          onSelectPluginTheme(selectionId);
                        } else {
                          onUpdateAppearance({ themeId: selectionId });
                        }
                      }}
                    />
                  </div>
                )}

                {pluginThemeState.fallback && (
                  <div
                    role="alert"
                    data-testid="kveria-settings-theme-fallback-warning"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--status-warning)",
                      color: "var(--status-warning)",
                    }}
                  >
                    {t.settingsPluginThemeFallbackWarning}
                  </div>
                )}

                <div
                  className="space-y-2"
                  data-testid="kveria-settings-avatar-block"
                >
                  <div className="flex items-center gap-2 font-medium">
                    <ProfileAvatarBadge avatar={avatar} size="md" />
                    <span>{t.profileAvatarSectionLabel}</span>
                  </div>
                  {onUpdateAvatar !== undefined && (
                    <EmojiAvatarPicker
                      locale={locale}
                      mode="avatar"
                      selectedEmoji={
                        avatar.kind === "emoji" ? avatar.value : undefined
                      }
                      selectedImageDataUrl={
                        avatar.kind === "image" ? avatar.value : undefined
                      }
                      initialsValue={
                        avatar.kind === "initials" ? avatar.value : "KV"
                      }
                      accentSeed={avatar.accentSeed ?? "indigo"}
                      onSelectEmoji={(emoji) =>
                        onUpdateAvatar({
                          kind: "emoji",
                          value: emoji,
                          accentSeed: avatar.accentSeed ?? "indigo",
                        })
                      }
                      onSelectImage={(dataUrl) =>
                        onUpdateAvatar({
                          kind: "image",
                          value: dataUrl,
                          accentSeed: avatar.accentSeed ?? "indigo",
                        })
                      }
                      onChangeInitials={(initials) =>
                        onUpdateAvatar({
                          kind: "initials",
                          value: initials.trim().length > 0 ? initials : "KV",
                          accentSeed: avatar.accentSeed ?? "indigo",
                        })
                      }
                      onSelectAccent={(accent) =>
                        onUpdateAvatar({
                          ...avatar,
                          accentSeed: accent === "default" ? "indigo" : accent,
                        })
                      }
                      onReset={() =>
                        onUpdateAvatar({ ...DEFAULT_PROFILE_AVATAR })
                      }
                    />
                  )}
                </div>

                <AccentColorPalette
                  locale={locale}
                  label={t.settingsAccentSeedLabel}
                  selectedAccent={appearance.accentSeed}
                  presetLabels={accentLabels}
                  swatchTestIdPrefix="kveria-accent-seed"
                  nativePickerTestId="kveria-theme-accent-color-picker"
                  hexInputTestId="kveria-theme-accent-hex-input"
                  onSelectAccent={(accent) => {
                    if (accent !== "default") {
                      onUpdateAppearance({ accentSeed: accent });
                    }
                  }}
                />

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={uiFontPresetId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsUiFontPresetLabel}
                    </label>
                    <select
                      id={uiFontPresetId}
                      value={
                        UI_FONT_PRESETS.find(
                          (p) => p.value === appearance.uiFontFamily,
                        )?.value ?? "custom"
                      }
                      onChange={(event) => {
                        if (event.target.value !== "custom") {
                          onUpdateAppearance({
                            uiFontFamily: event.target.value,
                          });
                        }
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {UI_FONT_PRESETS.map((p) => (
                        <option key={p.id} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                      <option value="custom">{t.settingsOptionCustom}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={uiFontCustomId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsUiFontCustomLabel}
                    </label>
                    <input
                      id={uiFontCustomId}
                      type="text"
                      value={appearance.uiFontFamily}
                      onChange={(event) =>
                        onUpdateAppearance({ uiFontFamily: event.target.value })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={uiFontSizeId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsUiFontSizeLabel} ({appearance.uiFontSizePx}px)
                    </label>
                    <input
                      id={uiFontSizeId}
                      type="range"
                      min={12}
                      max={18}
                      step={1}
                      value={appearance.uiFontSizePx}
                      onChange={(event) =>
                        onUpdateAppearance({
                          uiFontSizePx: Number(event.target.value),
                        })
                      }
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={editorFontPresetId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsEditorFontPresetLabel}
                    </label>
                    <select
                      id={editorFontPresetId}
                      value={
                        EDITOR_FONT_PRESETS.find(
                          (p) => p.value === appearance.editorFontFamily,
                        )?.value ?? "custom"
                      }
                      onChange={(event) => {
                        if (event.target.value !== "custom") {
                          onUpdateAppearance({
                            editorFontFamily: event.target.value,
                          });
                        }
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {EDITOR_FONT_PRESETS.map((p) => (
                        <option key={p.id} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                      <option value="custom">{t.settingsOptionCustom}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={editorFontCustomId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsEditorFontCustomLabel}
                    </label>
                    <input
                      id={editorFontCustomId}
                      type="text"
                      value={appearance.editorFontFamily}
                      onChange={(event) =>
                        onUpdateAppearance({
                          editorFontFamily: event.target.value,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={editorFontSizeId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsEditorFontSizeLabel} (
                      {appearance.editorFontSizePx}
                      px)
                    </label>
                    <input
                      id={editorFontSizeId}
                      type="range"
                      min={13}
                      max={24}
                      step={1}
                      value={appearance.editorFontSizePx}
                      onChange={(event) =>
                        onUpdateAppearance({
                          editorFontSizePx: Number(event.target.value),
                        })
                      }
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-4">
                  <div>
                    <label
                      htmlFor={editorLineHeightId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsEditorLineHeightLabel} (
                      {appearance.editorLineHeight.toFixed(2)})
                    </label>
                    <input
                      id={editorLineHeightId}
                      type="range"
                      min={1.4}
                      max={2.0}
                      step={0.05}
                      value={appearance.editorLineHeight}
                      onChange={(event) =>
                        onUpdateAppearance({
                          editorLineHeight: Number(event.target.value),
                        })
                      }
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={editorWidthId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsEditorWidthLabel}
                    </label>
                    <select
                      id={editorWidthId}
                      value={appearance.readableLineWidth}
                      onChange={(event) =>
                        onUpdateAppearance({
                          readableLineWidth: event.target
                            .value as LineWidthMode,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="narrow">
                        {t.settingsEditorWidthNarrow}
                      </option>
                      <option value="medium">
                        {t.settingsEditorWidthMedium}
                      </option>
                      <option value="wide">{t.settingsEditorWidthWide}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={densitySelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsDensityLabel}
                    </label>
                    <select
                      id={densitySelectId}
                      value={appearance.density}
                      onChange={(event) =>
                        onUpdateAppearance({
                          density: event.target.value as InterfaceDensity,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="comfortable">
                        {t.settingsDensityComfortable}
                      </option>
                      <option value="compact">
                        {t.settingsDensityCompact}
                      </option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={cornerStyleSelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsCornerStyleLabel}
                    </label>
                    <select
                      id={cornerStyleSelectId}
                      value={appearance.cornerStyle ?? "m3"}
                      onChange={(event) =>
                        onUpdateAppearance({
                          cornerStyle: event.target.value as CornerStyle,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="sharp">{t.settingsCornerSharp}</option>
                      <option value="m3">{t.settingsCornerM3}</option>
                      <option value="pill">{t.settingsCornerPill}</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={motionSpeedSelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsMotionSpeedLabel}
                    </label>
                    <select
                      id={motionSpeedSelectId}
                      data-testid="kveria-motion-speed-select"
                      value={appearance.motionSpeed ?? "standard"}
                      onChange={(event) =>
                        onUpdateAppearance({
                          motionSpeed: event.target.value as MotionSpeedMode,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="snappy">{t.settingsMotionSnappy}</option>
                      <option value="standard">
                        {t.settingsMotionStandard}
                      </option>
                      <option value="slow">{t.settingsMotionSlow}</option>
                      <option value="reduced">{t.settingsMotionReduced}</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={monoFontPresetId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsMonoFontPresetLabel}
                    </label>
                    <select
                      id={monoFontPresetId}
                      value={
                        MONO_FONT_PRESETS.find(
                          (p) => p.value === appearance.monoFontFamily,
                        )?.value ?? "custom"
                      }
                      onChange={(event) => {
                        if (event.target.value !== "custom") {
                          onUpdateAppearance({
                            monoFontFamily: event.target.value,
                          });
                        }
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {MONO_FONT_PRESETS.map((p) => (
                        <option key={p.id} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                      <option value="custom">{t.settingsOptionCustom}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={monoFontCustomId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsMonoFontCustomLabel}
                    </label>
                    <input
                      id={monoFontCustomId}
                      type="text"
                      value={appearance.monoFontFamily}
                      onChange={(event) =>
                        onUpdateAppearance({
                          monoFontFamily: event.target.value,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={monoFontSizeId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsMonoFontSizeLabel} ({appearance.monoFontSizePx}
                      px)
                    </label>
                    <input
                      id={monoFontSizeId}
                      type="range"
                      min={11}
                      max={18}
                      step={1}
                      value={appearance.monoFontSizePx}
                      onChange={(event) =>
                        onUpdateAppearance({
                          monoFontSizePx: Number(event.target.value),
                        })
                      }
                      className="w-full"
                    />
                  </div>
                </div>
              </section>
            )}

            {activeSection === "graph" && (
              <GraphCanvasSettingsSection
                locale={locale}
                graphConfig={resolvedGraphConfig}
                canvasConfig={resolvedCanvasConfig}
                onUpdateGraphConfig={(patch) => {
                  if (onUpdateGraphConfig !== undefined) {
                    onUpdateGraphConfig(patch);
                  } else {
                    onUpdateAppearance({ graph: patch });
                  }
                }}
                onResetGraphConfig={() => {
                  if (onResetGraphConfig !== undefined) {
                    onResetGraphConfig();
                  } else {
                    onUpdateAppearance({ graph: {} });
                  }
                }}
                onUpdateCanvasConfig={(patch) => {
                  if (onUpdateCanvasConfig !== undefined) {
                    onUpdateCanvasConfig(patch);
                  } else {
                    onUpdateAppearance({ canvas: patch });
                  }
                }}
                onResetCanvasConfig={() => {
                  if (onResetCanvasConfig !== undefined) {
                    onResetCanvasConfig();
                  } else {
                    onUpdateAppearance({ canvas: {} });
                  }
                }}
              />
            )}

            {/* Section 2: Editor & Files */}
            {activeSection === "editor" && (
              <section
                data-testid="kveria-settings-section-editor"
                aria-label={t.settingsEditorSection}
                className="kveria-card space-y-3 p-4"
              >
                <h2 className="text-sm font-semibold">
                  {t.settingsEditorSection}
                </h2>

                <div>
                  <label
                    htmlFor={defaultViewModeId}
                    className="mb-1 block font-medium"
                  >
                    {t.settingsDefaultViewModeLabel}
                  </label>
                  <select
                    id={defaultViewModeId}
                    value={editorBehavior.defaultViewMode}
                    onChange={(event) =>
                      onUpdateEditorBehavior({
                        defaultViewMode: event.target
                          .value as EditorDefaultViewMode,
                      })
                    }
                    className="min-h-8 w-full max-w-xs rounded-lg border px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <option value="live-preview">
                      {t.settingsViewModeLivePreview}
                    </option>
                    <option value="source">{t.settingsViewModeSource}</option>
                    <option value="reading">{t.settingsViewModeReading}</option>
                  </select>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {renderBooleanSwitch(
                    autoSaveSwitchId,
                    t.settingsAutoSaveLabel,
                    editorBehavior.autoSave,
                    (next) => onUpdateEditorBehavior({ autoSave: next }),
                  )}
                  {renderBooleanSwitch(
                    inlineTitleSwitchId,
                    t.settingsShowInlineTitleLabel,
                    editorBehavior.showInlineTitle,
                    (next) => onUpdateEditorBehavior({ showInlineTitle: next }),
                  )}
                  {renderBooleanSwitch(
                    lineNumbersSwitchId,
                    t.settingsShowLineNumbersLabel,
                    editorBehavior.showLineNumbers,
                    (next) => onUpdateEditorBehavior({ showLineNumbers: next }),
                    "kveria-switch-line-numbers",
                  )}
                  {renderBooleanSwitch(
                    autoPairSwitchId,
                    t.settingsAutoPairBracketsLabel,
                    editorBehavior.autoPairBrackets,
                    (next) =>
                      onUpdateEditorBehavior({ autoPairBrackets: next }),
                  )}
                  {renderBooleanSwitch(
                    spellcheckSwitchId,
                    t.settingsSpellcheckLabel,
                    editorBehavior.spellcheck,
                    (next) => onUpdateEditorBehavior({ spellcheck: next }),
                  )}
                  {renderBooleanSwitch(
                    vimSwitchId,
                    t.settingsVimModeLabel,
                    vimPreviewEnabled,
                    (next) => onToggleVimPreview(next),
                  )}
                </div>

                {activeVaultId !== null &&
                  onUpdateVaultSettings !== undefined && (
                    <fieldset
                      data-testid="kveria-settings-vault-placement"
                      className="space-y-2 rounded-lg border p-3"
                      style={{
                        backgroundColor: "var(--surface-panel)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <legend className="px-1 text-xs font-semibold">
                        {t.settingsVaultPlacementLegend}
                      </legend>
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="radio"
                          name="kveria-settings-vault-placement"
                          value="active-folder"
                          data-testid="kveria-settings-placement-active-folder"
                          checked={newFilePlacement === "active-folder"}
                          onChange={() => {
                            void onUpdateVaultSettings({
                              newFilePlacement: "active-folder",
                            });
                          }}
                        />
                        <span>
                          <span className="block font-medium">
                            {t.settingsVaultPlacementActiveFolder}
                          </span>
                          <span
                            className="block text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.settingsVaultPlacementActiveFolderHint}
                          </span>
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="radio"
                          name="kveria-settings-vault-placement"
                          value="always-default"
                          data-testid="kveria-settings-placement-always-default"
                          checked={newFilePlacement === "always-default"}
                          onChange={() => {
                            void onUpdateVaultSettings({
                              newFilePlacement: "always-default",
                            });
                          }}
                        />
                        <span>
                          <span className="block font-medium">
                            {t.settingsVaultPlacementAlwaysDefault}
                          </span>
                          <span
                            className="block text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.settingsVaultPlacementAlwaysDefaultHint}
                          </span>
                        </span>
                      </label>
                      {defaultTargetSourceId !== null && (
                        <p
                          className="text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.settingsVaultDefaultSourceLabel}:{" "}
                          <span className="font-mono font-semibold">
                            {defaultTargetSourceId}
                          </span>
                        </p>
                      )}
                      <div className="pt-1">
                        <label
                          htmlFor={linkUpdatePolicySelectId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsLinkUpdatePolicyLabel}
                        </label>
                        <select
                          id={linkUpdatePolicySelectId}
                          data-testid="kveria-settings-link-policy-select"
                          value={linkUpdatePolicy}
                          onChange={(event) => {
                            void onUpdateVaultSettings({
                              linkUpdatePolicy: event.target
                                .value as VaultLinkUpdatePolicy,
                            });
                          }}
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <option value="always">
                            {t.settingsLinkUpdatePolicyAlways}
                          </option>
                          <option value="ask">
                            {t.settingsLinkUpdatePolicyAsk}
                          </option>
                          <option value="never">
                            {t.settingsLinkUpdatePolicyNever}
                          </option>
                        </select>
                        <p
                          className="mt-1 text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.settingsLinkUpdatePolicyHint}
                        </p>
                      </div>
                    </fieldset>
                  )}

                <div
                  className="space-y-3 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <h3 className="text-xs font-semibold">
                    {t.settingsAttachmentsHeading}
                  </h3>

                  <div>
                    <label
                      htmlFor={attachmentModeSelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsAttachmentStorageModeLabel}
                    </label>
                    <select
                      id={attachmentModeSelectId}
                      data-testid="kveria-attachment-storage-mode-select"
                      value={attachmentStorageMode}
                      onChange={(event) => {
                        void onUpdateAttachmentSettings?.({
                          attachmentStorageMode: event.target
                            .value as VaultAttachmentStorageMode,
                        });
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="relative-assets">
                        {t.settingsAttachmentModeRelativeAssets}
                      </option>
                      <option value="same-folder">
                        {t.settingsAttachmentModeSameFolder}
                      </option>
                      <option value="vault-assets">
                        {t.settingsAttachmentModeVaultAssets}
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    {renderBooleanSwitch(
                      compressImagesSwitchId,
                      t.settingsCompressOversizedImagesLabel,
                      compressOversizedImages,
                      (next) => {
                        void onUpdateAttachmentSettings?.({
                          compressOversizedImages: next,
                        });
                      },
                      "kveria-switch-compress-oversized-images",
                    )}
                    <p
                      className="text-[11px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.settingsCompressOversizedImagesHint}
                    </p>
                  </div>

                  {onFindUnusedAttachments !== undefined && (
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className="text-[11px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.settingsUnusedAttachmentsReadOnlyNotice}
                        </span>
                        <button
                          type="button"
                          data-testid="kveria-find-unused-attachments-button"
                          disabled={unusedAttachmentsScanning}
                          onClick={() => {
                            void onFindUnusedAttachments();
                          }}
                          className="kveria-btn kveria-btn-tonal px-3 py-1 text-xs font-semibold"
                        >
                          {unusedAttachmentsScanning
                            ? t.settingsFindUnusedAttachmentsScanning
                            : t.settingsFindUnusedAttachmentsButton}
                        </button>
                      </div>

                      {unusedAttachmentsError !== null && (
                        <p
                          role="alert"
                          className="rounded border px-2.5 py-1.5 text-xs"
                          style={{
                            borderColor: "var(--border-k5-highlight)",
                            color: "var(--text-primary)",
                          }}
                        >
                          {unusedAttachmentsError}
                        </p>
                      )}

                      {unusedAttachmentsReport !== null && (
                        <div
                          data-testid="kveria-unused-attachments-report"
                          className="space-y-1.5 rounded-lg border p-2.5 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <p className="font-semibold">
                            {t.settingsUnusedAttachmentsSummaryFormat
                              .replace(
                                "{unused}",
                                String(
                                  unusedAttachmentsReport.unusedAttachments
                                    .length,
                                ),
                              )
                              .replace(
                                "{scanned}",
                                String(
                                  unusedAttachmentsReport.scannedAttachmentCount,
                                ),
                              )
                              .replace(
                                "{bytes}",
                                `${unusedAttachmentsReport.totalReclaimableBytes} B`,
                              )}
                          </p>
                          {unusedAttachmentsReport.unusedAttachments.length ===
                          0 ? (
                            <p style={{ color: "var(--text-muted)" }}>
                              {t.settingsUnusedAttachmentsEmpty}
                            </p>
                          ) : (
                            <ul className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                              {unusedAttachmentsReport.unusedAttachments.map(
                                (att) => (
                                  <li
                                    key={`${att.sourceRefId}:${att.relativePath}`}
                                    className="flex items-center justify-between gap-2"
                                  >
                                    <span className="truncate">
                                      {att.sourceRefId}/{att.relativePath}
                                    </span>
                                    <span
                                      className="shrink-0"
                                      style={{ color: "var(--text-muted)" }}
                                    >
                                      {att.byteSize} B
                                    </span>
                                  </li>
                                ),
                              )}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Section 3: Hotkeys */}
            {activeSection === "hotkeys" && (
              <section
                data-testid="kveria-settings-section-hotkeys"
                aria-label={t.settingsHotkeysSection}
                className="kveria-card space-y-3 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">
                      {t.settingsHotkeysSection}
                    </h2>
                    <p style={{ color: "var(--text-muted)" }}>
                      {t.settingsHotkeysDescription}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="kveria-hotkeys-reset"
                    onClick={() => {
                      setHotkeyDrafts({});
                      setHotkeyFormatError(null);
                      void onUpdateKeymapOverrides({});
                    }}
                    className="kveria-btn px-3 py-1 text-xs font-medium"
                  >
                    {t.settingsHotkeysResetButton}
                  </button>
                </div>

                <div
                  className="space-y-2.5 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <h3 className="text-xs font-semibold">
                    {t.settingsWorkspaceWmHeading}
                  </h3>
                  <p
                    className="text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {t.settingsWmGestureHint}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={wmModKeySelectId}
                        className="mb-1 block font-medium"
                      >
                        {t.settingsWmModKeyLabel}
                      </label>
                      <select
                        id={wmModKeySelectId}
                        data-testid="kveria-wm-modkey-select"
                        value={workspaceWm.modKey}
                        onChange={(event) =>
                          onUpdateWorkspaceWm?.({
                            modKey: event.target
                              .value as ProfileWorkspaceModKey,
                          })
                        }
                        className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                        style={{
                          backgroundColor: "var(--surface-canvas)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <option value="Alt">{t.settingsWmModKeyAlt}</option>
                        <option value="Meta">{t.settingsWmModKeyMeta}</option>
                      </select>
                    </div>
                    <div className="flex items-end">
                      {renderBooleanSwitch(
                        wmDragToDockSwitchId,
                        t.settingsWmDragToDockLabel,
                        workspaceWm.enableDragToDock,
                        (next) =>
                          onUpdateWorkspaceWm?.({ enableDragToDock: next }),
                        "kveria-switch-drag-to-dock",
                      )}
                    </div>
                  </div>
                </div>

                {hotkeyFormatError !== null && (
                  <div
                    role="alert"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      borderColor: "var(--status-danger)",
                      color: "var(--status-danger)",
                    }}
                  >
                    {hotkeyFormatError}
                  </div>
                )}

                {keybindingConflicts.length > 0 && (
                  <div
                    role="alert"
                    data-testid="kveria-hotkeys-conflict-banner"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-k5-highlight)",
                      borderColor: "var(--status-danger)",
                      color: "var(--status-danger)",
                    }}
                  >
                    <strong>{t.settingsHotkeysConflictAlert}:</strong>{" "}
                    {keybindingConflicts
                      .map(
                        (c) =>
                          `${c.normalizedChord} (${c.primaryCommandId} vs ${c.conflictingCommandId})`,
                      )
                      .join("; ")}
                  </div>
                )}

                <div className="space-y-2">
                  {resolvedBindings.map((binding) => {
                    const draftVal =
                      hotkeyDrafts[binding.commandId] ?? binding.chord;
                    const inputId = `kveria-hotkey-${binding.commandId}`;
                    return (
                      <div
                        key={binding.commandId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                        style={{
                          backgroundColor: "var(--surface-panel)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={inputId}
                            className="block font-medium"
                          >
                            {binding.description}
                          </label>
                          <span
                            className="font-mono text-[10px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {binding.commandId} · {binding.when}
                          </span>
                        </div>
                        <input
                          id={inputId}
                          type="text"
                          value={draftVal}
                          onChange={(event) => {
                            const val = event.target.value;
                            setHotkeyDrafts((prev) => ({
                              ...prev,
                              [binding.commandId]: val,
                            }));
                          }}
                          onBlur={(event) =>
                            handleHotkeyCommit(
                              binding.commandId,
                              event.target.value,
                            )
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handleHotkeyCommit(
                                binding.commandId,
                                event.currentTarget.value,
                              );
                            }
                          }}
                          className="min-h-7 w-36 rounded border px-2 py-1 font-mono text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 4: Privacy, Cost & AI */}
            {activeSection === "privacy" && (
              <section
                data-testid="kveria-settings-section-privacy"
                aria-label={t.settingsPrivacySection}
                className="kveria-card space-y-3 p-4"
              >
                <h2 className="text-sm font-semibold">
                  {t.settingsPrivacySection}
                </h2>

                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="space-y-0.5">
                    <label
                      id={airGapLabelId}
                      htmlFor={airGapSwitchId}
                      className="block font-semibold"
                    >
                      {t.settingsAirGapLabel}
                    </label>
                    <p style={{ color: "var(--text-muted)" }}>
                      {t.settingsAirGapDescription}
                    </p>
                  </div>
                  <button
                    id={airGapSwitchId}
                    type="button"
                    role="switch"
                    aria-checked={privacyCost.airGapped}
                    aria-labelledby={airGapLabelId}
                    onClick={() =>
                      onUpdatePrivacyCost({ airGapped: !privacyCost.airGapped })
                    }
                    className="min-h-7 min-w-12 rounded-full border px-3 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: privacyCost.airGapped
                        ? "var(--accent-primary)"
                        : "var(--surface-elevated)",
                      borderColor: privacyCost.airGapped
                        ? "var(--accent-primary)"
                        : "var(--border-subtle)",
                      color: privacyCost.airGapped
                        ? "var(--md-on-primary)"
                        : "var(--text-primary)",
                    }}
                  >
                    {privacyCost.airGapped
                      ? t.settingsStateOn
                      : t.settingsStateOff}
                  </button>
                </div>

                {privacyCost.airGapped && (
                  <p
                    role="status"
                    data-testid="kveria-airgap-notice"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-k5-highlight)",
                      borderColor: "var(--border-k5-highlight)",
                    }}
                  >
                    {t.settingsAirGapActiveNotice}
                  </p>
                )}

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={confirmUsdId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsConfirmThresholdLabel}
                    </label>
                    <input
                      id={confirmUsdId}
                      type="number"
                      min="0"
                      step="0.05"
                      value={privacyCost.confirmationThresholdUsd}
                      onChange={(event) => {
                        const parsed = Number.parseFloat(event.target.value);
                        if (Number.isFinite(parsed) && parsed >= 0) {
                          onUpdatePrivacyCost({
                            confirmationThresholdUsd: parsed,
                          });
                        }
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={turnCapUsdId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsTurnCapLabel}
                    </label>
                    <input
                      id={turnCapUsdId}
                      type="number"
                      min="0.05"
                      step="0.05"
                      value={privacyCost.perTurnCapUsd}
                      onChange={(event) => {
                        const parsed = Number.parseFloat(event.target.value);
                        if (Number.isFinite(parsed) && parsed > 0) {
                          onUpdatePrivacyCost({ perTurnCapUsd: parsed });
                        }
                      }}
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={runtimeSelectId}
                      className="mb-1 block font-medium"
                    >
                      {t.settingsAgentRuntimeLabel}
                    </label>
                    <select
                      id={runtimeSelectId}
                      value={privacyCost.agentRuntime}
                      onChange={(event) =>
                        onUpdatePrivacyCost({
                          agentRuntime: event.target
                            .value as AgentRuntimePreference,
                        })
                      }
                      className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <option value="built-in">
                        {t.settingsRuntimeBuiltIn}
                      </option>
                      <option value="external-acp">
                        {t.settingsRuntimeExternalAcp}
                      </option>
                    </select>
                  </div>
                </div>
              </section>
            )}

            {/* Section 5: AI Providers */}
            {activeSection === "providers" && (
              <section
                data-testid="kveria-settings-section-providers"
                aria-label={t.settingsProvidersSection}
                className="kveria-card space-y-4 p-4"
              >
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold">
                    {t.settingsProvidersSection}
                  </h2>
                  <p style={{ color: "var(--text-muted)" }}>
                    {t.settingsProvidersIntro}
                  </p>
                </div>

                {privacyCost.airGapped && (
                  <p
                    role="status"
                    data-testid="kveria-providers-airgap-notice"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-k5-highlight)",
                      borderColor: "var(--border-k5-highlight)",
                    }}
                  >
                    {t.settingsProvidersAirGapNotice}
                  </p>
                )}

                <div
                  className="space-y-2 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <label
                    htmlFor={activeProviderSelectId}
                    className="block font-semibold"
                  >
                    {t.settingsActiveProviderLabel}
                  </label>
                  <select
                    id={activeProviderSelectId}
                    data-testid="kveria-active-provider-select"
                    value={effectiveActiveProviderId ?? ""}
                    disabled={providers.length === 0}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      if (nextId.length > 0) {
                        void onSelectActiveProvider?.(nextId);
                      }
                    }}
                    className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  >
                    {providers.length === 0 ? (
                      <option value="">{t.settingsActiveProviderNone}</option>
                    ) : (
                      providers.map((binding) => (
                        <option key={binding.id} value={binding.id}>
                          {getProviderDisplayLabel(binding)} — {binding.modelId}{" "}
                          ({providerTierLabel(binding.endpointUrl)})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {(providerNotice !== null || providerError !== null) && (
                  <div className="space-y-2">
                    {providerNotice !== null && (
                      <p
                        role="status"
                        data-testid="kveria-provider-notice"
                        className="rounded-lg border px-3 py-2 text-xs"
                        style={{
                          backgroundColor: "var(--surface-panel)",
                          borderColor: "var(--accent-primary)",
                        }}
                      >
                        {providerNotice}
                      </p>
                    )}
                    {providerError !== null && (
                      <p
                        role="alert"
                        data-testid="kveria-provider-error"
                        className="rounded-lg border px-3 py-2 text-xs"
                        style={{
                          backgroundColor: "var(--surface-panel)",
                          borderColor: "var(--status-danger)",
                          color: "var(--status-danger)",
                        }}
                      >
                        {providerError}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold">
                    {t.settingsProviderListHeading}
                  </h3>
                  <button
                    type="button"
                    data-testid="kveria-provider-add-button"
                    onClick={() => openAddProviderForm()}
                    className="kveria-btn kveria-btn-primary inline-flex min-h-7 items-center gap-1.5 px-3 py-1 text-xs font-semibold"
                  >
                    <IconPlus size={14} />
                    <span>{t.settingsProviderAddButton}</span>
                  </button>
                </div>

                {providerFormOpen && (
                  <form
                    data-testid="kveria-provider-form"
                    onSubmit={(event) => {
                      void handleProviderFormSubmit(event);
                    }}
                    className="space-y-3 rounded-lg border p-3"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--accent-primary)",
                    }}
                  >
                    <h3 className="text-xs font-semibold">
                      {providerEditingId !== null
                        ? t.settingsProviderFormEditTitle
                        : t.settingsProviderFormAddTitle}
                    </h3>

                    {providerEditingId === null && (
                      <div>
                        <label
                          htmlFor={providerPresetSelectId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderPresetLabel}
                        </label>
                        <select
                          id={providerPresetSelectId}
                          data-testid="kveria-provider-preset-select"
                          value={providerPresetId}
                          aria-describedby={
                            selectedProviderPreset !== undefined
                              ? providerPresetHintId
                              : undefined
                          }
                          onChange={(event) =>
                            handleProviderPresetChange(event.target.value)
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-primary)",
                          }}
                        >
                          <option value="">
                            {t.settingsProviderPresetCustom}
                          </option>
                          {LLM_PROVIDER_PRESET_CATEGORIES.map((category) => {
                            const entries = LLM_PROVIDER_PRESETS.filter(
                              (preset) => preset.category === category,
                            );
                            if (entries.length === 0) {
                              return null;
                            }
                            return (
                              <optgroup
                                key={category}
                                label={providerPresetCategoryLabel(category)}
                              >
                                {entries.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    {getProviderPresetLabel(preset.id, locale)}
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </select>
                        {selectedProviderPreset !== undefined && (
                          <p
                            id={providerPresetHintId}
                            data-testid="kveria-provider-preset-hint"
                            className="mt-1 text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {getProviderPresetHint(
                              selectedProviderPreset.hintKey,
                              locale,
                            )}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={providerIdInputId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderIdLabel}
                        </label>
                        <input
                          id={providerIdInputId}
                          type="text"
                          data-testid="kveria-provider-id-input"
                          value={providerForm.id}
                          placeholder={t.settingsProviderIdPlaceholder}
                          aria-invalid={providerFieldErrors.id !== undefined}
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              id: event.target.value,
                            }))
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor:
                              providerFieldErrors.id !== undefined
                                ? "var(--status-danger)"
                                : "var(--border-subtle)",
                          }}
                        />
                        {providerFieldErrors.id !== undefined && (
                          <p
                            role="alert"
                            data-testid="kveria-provider-error-id"
                            className="mt-1 text-[11px]"
                            style={{ color: "var(--status-danger)" }}
                          >
                            {providerErrorMessage(providerFieldErrors.id)}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor={providerLabelInputId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderLabelLabel}
                        </label>
                        <input
                          id={providerLabelInputId}
                          type="text"
                          data-testid="kveria-provider-label-input"
                          value={providerForm.label}
                          placeholder={t.settingsProviderLabelPlaceholder}
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              label: event.target.value,
                            }))
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                          }}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={providerKindSelectId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderKindLabel}
                        </label>
                        <select
                          id={providerKindSelectId}
                          data-testid="kveria-provider-kind-select"
                          value={providerForm.kind}
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              kind:
                                event.target.value === "plugin"
                                  ? "plugin"
                                  : "builtin",
                            }))
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--text-primary)",
                          }}
                        >
                          <option value="builtin">
                            {t.settingsProviderKindBuiltin}
                          </option>
                          <option value="plugin">
                            {t.settingsProviderKindPlugin}
                          </option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor={providerModelInputId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderModelLabel}
                        </label>
                        <input
                          id={providerModelInputId}
                          type="text"
                          data-testid="kveria-provider-model-input"
                          value={providerForm.modelId}
                          placeholder={t.settingsProviderModelPlaceholder}
                          aria-invalid={
                            providerFieldErrors.modelId !== undefined
                          }
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              modelId: event.target.value,
                            }))
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor:
                              providerFieldErrors.modelId !== undefined
                                ? "var(--status-danger)"
                                : "var(--border-subtle)",
                          }}
                        />
                        {providerFieldErrors.modelId !== undefined && (
                          <p
                            role="alert"
                            data-testid="kveria-provider-error-model"
                            className="mt-1 text-[11px]"
                            style={{ color: "var(--status-danger)" }}
                          >
                            {providerErrorMessage(providerFieldErrors.modelId)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={providerEndpointInputId}
                        className="mb-1 block font-medium"
                      >
                        {t.settingsProviderEndpointLabel}
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          id={providerEndpointInputId}
                          type="url"
                          data-testid="kveria-provider-endpoint-input"
                          value={providerForm.endpointUrl}
                          placeholder={t.settingsProviderEndpointPlaceholder}
                          aria-invalid={
                            providerFieldErrors.endpointUrl !== undefined ||
                            providerFieldErrors.airGap !== undefined
                          }
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              endpointUrl: event.target.value,
                            }))
                          }
                          className="min-h-8 min-w-52 flex-1 rounded-lg border px-2.5 py-1 font-mono text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor:
                              providerFieldErrors.endpointUrl !== undefined ||
                              providerFieldErrors.airGap !== undefined
                                ? "var(--status-danger)"
                                : "var(--border-subtle)",
                          }}
                        />
                        <span
                          data-testid="kveria-provider-tier-badge"
                          className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            borderColor: "var(--border-subtle)",
                            backgroundColor: "var(--surface-elevated)",
                          }}
                        >
                          {t.settingsProviderTierLabel}:{" "}
                          {providerTierLabel(providerForm.endpointUrl)}
                        </span>
                      </div>
                      {providerFieldErrors.endpointUrl !== undefined && (
                        <p
                          role="alert"
                          data-testid="kveria-provider-error-endpoint"
                          className="mt-1 text-[11px]"
                          style={{ color: "var(--status-danger)" }}
                        >
                          {providerErrorMessage(
                            providerFieldErrors.endpointUrl,
                          )}
                        </p>
                      )}
                      {providerFieldErrors.airGap !== undefined && (
                        <p
                          role="alert"
                          data-testid="kveria-provider-error-airgap"
                          className="mt-1 text-[11px]"
                          style={{ color: "var(--status-danger)" }}
                        >
                          {providerErrorMessage(providerFieldErrors.airGap)}
                        </p>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={providerCredentialRefInputId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderCredentialRefLabel}
                        </label>
                        <input
                          id={providerCredentialRefInputId}
                          type="text"
                          data-testid="kveria-provider-credential-ref-input"
                          value={providerForm.credentialKeyRef}
                          placeholder={
                            t.settingsProviderCredentialRefPlaceholder
                          }
                          aria-invalid={
                            providerFieldErrors.credentialKeyRef !== undefined
                          }
                          onChange={(event) =>
                            setProviderForm((prev) => ({
                              ...prev,
                              credentialKeyRef: event.target.value,
                            }))
                          }
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 font-mono text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor:
                              providerFieldErrors.credentialKeyRef !== undefined
                                ? "var(--status-danger)"
                                : "var(--border-subtle)",
                          }}
                        />
                        {providerFieldErrors.credentialKeyRef !== undefined && (
                          <p
                            role="alert"
                            data-testid="kveria-provider-error-credential-ref"
                            className="mt-1 text-[11px]"
                            style={{ color: "var(--status-danger)" }}
                          >
                            {providerErrorMessage(
                              providerFieldErrors.credentialKeyRef,
                            )}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor={providerSecretInputId}
                          className="mb-1 block font-medium"
                        >
                          {t.settingsProviderSecretLabel}
                        </label>
                        <input
                          id={providerSecretInputId}
                          ref={providerSecretInputRef}
                          type="password"
                          autoComplete="off"
                          spellCheck={false}
                          data-testid="kveria-provider-secret-input"
                          placeholder={t.settingsProviderSecretPlaceholder}
                          className="min-h-8 w-full rounded-lg border px-2.5 py-1 text-xs"
                          style={{
                            backgroundColor: "var(--surface-canvas)",
                            borderColor: "var(--border-subtle)",
                          }}
                        />
                      </div>
                    </div>

                    <p
                      className="text-[11px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.settingsProviderSecretHint}
                    </p>

                    {providerLocalError !== null && (
                      <p
                        role="alert"
                        data-testid="kveria-provider-local-error"
                        className="rounded border px-2.5 py-1.5 text-xs"
                        style={{
                          borderColor: "var(--status-danger)",
                          color: "var(--status-danger)",
                        }}
                      >
                        {providerLocalError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="kveria-provider-store-credential-button"
                        onClick={() => {
                          void handleStoreCredential();
                        }}
                        className="kveria-btn min-h-8 px-3 py-1 text-xs font-semibold"
                      >
                        {t.settingsProviderStoreCredentialButton}
                      </button>
                      <button
                        type="button"
                        data-testid="kveria-provider-cancel-button"
                        onClick={resetProviderForm}
                        className="kveria-btn min-h-8 px-3 py-1 text-xs"
                      >
                        {t.settingsProviderCancelButton}
                      </button>
                      <button
                        type="submit"
                        data-testid="kveria-provider-save-button"
                        className="kveria-btn kveria-btn-primary min-h-8 px-3.5 py-1 text-xs font-semibold"
                      >
                        {t.settingsProviderSaveButton}
                      </button>
                    </div>
                  </form>
                )}

                {providers.length === 0 ? (
                  <p
                    data-testid="kveria-provider-empty-state"
                    className="rounded-lg border px-3 py-4 text-center text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {t.settingsProviderEmptyState}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {providers.map((binding) => {
                      const tier = classifyProviderEndpointForUi(
                        binding.endpointUrl,
                      );
                      const isActive = binding.id === effectiveActiveProviderId;
                      const credentialEntry =
                        binding.credentialKeyRef !== undefined
                          ? credentialRefs.find(
                              (entry) =>
                                entry.keyRef === binding.credentialKeyRef,
                            )
                          : undefined;
                      const blockedByAirGap =
                        privacyCost.airGapped && tier === "cloud";
                      return (
                        <article
                          key={binding.id}
                          data-testid={`kveria-provider-entry-${binding.id}`}
                          data-provider-tier={tier}
                          data-provider-active={isActive ? "true" : "false"}
                          className="space-y-2 rounded-lg border p-3"
                          style={{
                            backgroundColor: "var(--surface-panel)",
                            borderColor: isActive
                              ? "var(--accent-primary)"
                              : "var(--border-subtle)",
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold">
                                {getProviderDisplayLabel(binding)}
                              </span>
                              <span
                                className="rounded border px-1.5 py-0.5 font-mono text-[11px]"
                                style={{
                                  borderColor: "var(--border-subtle)",
                                }}
                              >
                                {binding.id}
                              </span>
                              <span
                                className="rounded border px-1.5 py-0.5 text-[11px]"
                                style={{
                                  borderColor: "var(--border-subtle)",
                                }}
                              >
                                {binding.kind === "plugin"
                                  ? t.settingsProviderKindPlugin
                                  : t.settingsProviderKindBuiltin}
                              </span>
                              <span
                                data-testid={`kveria-provider-tier-${binding.id}`}
                                className="rounded border px-1.5 py-0.5 text-[11px]"
                                style={{
                                  borderColor: blockedByAirGap
                                    ? "var(--status-danger)"
                                    : "var(--border-subtle)",
                                  color: blockedByAirGap
                                    ? "var(--status-danger)"
                                    : undefined,
                                }}
                              >
                                {providerTierLabel(binding.endpointUrl)}
                              </span>
                              {isActive && (
                                <span
                                  data-testid={`kveria-provider-active-badge-${binding.id}`}
                                  className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: "var(--accent-primary)",
                                    color: "var(--md-on-primary)",
                                  }}
                                >
                                  {t.settingsProviderActiveBadge}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {!isActive && (
                                <button
                                  type="button"
                                  data-testid={`kveria-provider-activate-${binding.id}`}
                                  onClick={() => {
                                    void onSelectActiveProvider?.(binding.id);
                                  }}
                                  className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-semibold"
                                >
                                  {t.settingsProviderSetActiveButton}
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`kveria-provider-edit-${binding.id}`}
                                onClick={() => openEditProviderForm(binding)}
                                className="kveria-btn inline-flex min-h-7 items-center gap-1 px-2.5 py-1 text-xs"
                              >
                                <IconEdit size={13} />
                                <span>{t.settingsProviderEditButton}</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`kveria-provider-remove-${binding.id}`}
                                onClick={() => {
                                  void onRemoveProvider?.(binding.id);
                                }}
                                className="kveria-btn inline-flex min-h-7 items-center gap-1 px-2.5 py-1 text-xs"
                                style={{
                                  borderColor: "var(--status-danger)",
                                  color: "var(--status-danger)",
                                }}
                              >
                                <IconTrash size={13} />
                                <span>{t.settingsProviderRemoveButton}</span>
                              </button>
                            </div>
                          </div>

                          <div className="grid gap-1.5 text-[11px] sm:grid-cols-2">
                            <div>
                              <span style={{ color: "var(--text-muted)" }}>
                                {t.settingsProviderModelLabel}:{" "}
                              </span>
                              <span className="font-mono">
                                {binding.modelId}
                              </span>
                            </div>
                            <div className="break-all">
                              <span style={{ color: "var(--text-muted)" }}>
                                {t.settingsProviderEndpointLabel}:{" "}
                              </span>
                              <span className="font-mono">
                                {binding.endpointUrl}
                              </span>
                            </div>
                            <div>
                              <span style={{ color: "var(--text-muted)" }}>
                                {t.settingsProviderCredentialRefLabel}:{" "}
                              </span>
                              {binding.credentialKeyRef !== undefined &&
                              binding.credentialKeyRef.length > 0 ? (
                                <>
                                  <span className="font-mono">
                                    {binding.credentialKeyRef}
                                  </span>
                                  <span
                                    data-testid={`kveria-provider-credential-status-${binding.id}`}
                                    className="ml-1.5"
                                    style={{
                                      color:
                                        credentialEntry !== undefined
                                          ? "var(--status-success)"
                                          : "var(--status-warning)",
                                    }}
                                  >
                                    {credentialEntry !== undefined
                                      ? t.settingsProviderCredentialStored
                                      : t.settingsProviderCredentialMissing}
                                  </span>
                                </>
                              ) : (
                                <span style={{ color: "var(--text-muted)" }}>
                                  {t.settingsProviderCredentialUnconfigured}
                                </span>
                              )}
                            </div>
                            {binding.credentialKeyRef !== undefined &&
                              binding.credentialKeyRef.length > 0 &&
                              credentialEntry !== undefined && (
                                <div>
                                  <button
                                    type="button"
                                    data-testid={`kveria-provider-delete-credential-${binding.id}`}
                                    onClick={() => {
                                      void onDeleteCredential?.(
                                        binding.credentialKeyRef!,
                                      );
                                    }}
                                    className="kveria-btn min-h-7 px-2.5 py-1 text-[11px]"
                                    style={{
                                      borderColor: "var(--status-danger)",
                                      color: "var(--status-danger)",
                                    }}
                                  >
                                    {t.settingsProviderCredentialDeleteButton}
                                  </button>
                                </div>
                              )}
                          </div>

                          {blockedByAirGap && (
                            <p
                              role="alert"
                              data-testid={`kveria-provider-airgap-block-${binding.id}`}
                              className="rounded border px-2.5 py-1.5 text-[11px]"
                              style={{
                                borderColor: "var(--status-danger)",
                                color: "var(--status-danger)",
                              }}
                            >
                              {t.settingsProviderErrorAirGapBlocked}
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}

                <div
                  className="space-y-2 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <h3 className="text-xs font-semibold">
                    {t.settingsPluginProvidersHeading}
                  </h3>
                  {pluginProviderVisibility.activeProviders.length === 0 &&
                  pluginProviderVisibility.pendingPlugins.length === 0 ? (
                    <p
                      data-testid="kveria-provider-plugin-empty"
                      className="text-[11px]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {t.settingsPluginProvidersEmpty}
                    </p>
                  ) : (
                    <div
                      data-testid="kveria-provider-plugin-list"
                      className="space-y-2"
                    >
                      {pluginProviderVisibility.activeProviders.map((entry) => {
                        const pluginEntry = plugins.find(
                          (plugin) => plugin.id === entry.pluginId,
                        );
                        const pluginStatus =
                          pluginEntry !== undefined
                            ? resolvePluginActivationStatus(pluginEntry)
                            : "active";
                        const statusMeta = getActivationStatusBadgeMeta(
                          pluginStatus,
                          locale,
                        );
                        return (
                          <article
                            key={`${entry.pluginId}:${entry.providerId}`}
                            data-testid={`kveria-provider-plugin-entry-${entry.pluginId}-${entry.providerId}`}
                            data-plugin-state={pluginStatus}
                            className="space-y-1.5 rounded-lg border p-2.5 text-[11px]"
                            style={{
                              backgroundColor: "var(--surface-canvas)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">
                                  {entry.providerLabel}
                                </span>
                                <span
                                  className="rounded border px-1.5 py-0.5"
                                  style={{
                                    borderColor: "var(--border-subtle)",
                                  }}
                                >
                                  {entry.pluginName}
                                </span>
                                <span
                                  className="rounded border px-1.5 py-0.5"
                                  style={{
                                    borderColor: "var(--border-subtle)",
                                  }}
                                >
                                  {providerTierLabel(
                                    entry.baseUrl ?? "http://127.0.0.1/plugin",
                                  )}
                                </span>
                                {entry.offlineMode && (
                                  <span
                                    className="rounded border px-1.5 py-0.5"
                                    style={{
                                      borderColor: "var(--border-subtle)",
                                    }}
                                  >
                                    {t.settingsPluginProviderOfflineBadge}
                                  </span>
                                )}
                                <span className="rounded-full border px-2 py-0.5 font-semibold">
                                  {statusMeta.icon} {statusMeta.label}
                                </span>
                              </div>
                              <button
                                type="button"
                                data-testid={`kveria-provider-plugin-add-${entry.pluginId}-${entry.providerId}`}
                                onClick={() =>
                                  openAddProviderForm({
                                    id: buildSuggestedPluginProviderId(
                                      entry.pluginId,
                                      entry.providerId,
                                    ),
                                    label: entry.providerLabel,
                                    kind: "plugin",
                                    modelId:
                                      entry.models[0] ?? entry.providerId,
                                    endpointUrl:
                                      entry.baseUrl ??
                                      "http://127.0.0.1/plugin/v1",
                                  })
                                }
                                className="kveria-btn min-h-7 px-2.5 py-1 text-[11px] font-semibold"
                              >
                                {t.settingsPluginProviderAddButton}
                              </button>
                            </div>
                            <div className="font-mono">
                              {entry.providerId}
                              {entry.baseUrl !== undefined
                                ? ` · ${entry.baseUrl}`
                                : ""}
                              {entry.models.length > 0
                                ? ` · ${entry.models.join(", ")}`
                                : ""}
                            </div>
                          </article>
                        );
                      })}
                      {pluginProviderVisibility.pendingPlugins.map((entry) => {
                        const stateLabel =
                          entry.state === "consent_required"
                            ? t.settingsPluginStatusConsentRequired
                            : entry.state === "escalation_paused"
                              ? t.settingsPluginStatusEscalationPaused
                              : entry.state === "error"
                                ? t.settingsPluginStatusError
                                : t.settingsPluginStatusDisabled;
                        return (
                          <article
                            key={`pending:${entry.pluginId}`}
                            data-testid={`kveria-provider-plugin-pending-${entry.pluginId}`}
                            data-plugin-state={entry.state}
                            className="space-y-1 rounded-lg border p-2.5 text-[11px]"
                            style={{
                              backgroundColor: "var(--surface-canvas)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">
                                {entry.pluginName}
                              </span>
                              <span
                                className="rounded-full border px-2 py-0.5 font-semibold"
                                style={{
                                  borderColor: "var(--border-subtle)",
                                }}
                              >
                                {t.settingsPluginProviderStateLabel}:{" "}
                                {stateLabel}
                              </span>
                            </div>
                            <p style={{ color: "var(--text-muted)" }}>
                              {t.settingsProviderPluginConsentHint}
                            </p>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Section 6: Plugins (.kvpkg) */}
            {activeSection === "plugins" && (
              <section
                data-testid="kveria-settings-section-plugins"
                aria-label={t.settingsPluginsSection}
                className="kveria-card space-y-3 p-4"
              >
                <h2 className="text-sm font-semibold">
                  {t.settingsPluginsSection}
                </h2>

                {pluginNotice !== null && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="kveria-plugin-notice"
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--accent-primary)",
                    }}
                  >
                    <span>{pluginNotice}</span>
                    <button
                      type="button"
                      onClick={onDismissPluginBanner}
                      className="kveria-btn min-h-6 min-w-6 px-2 py-0.5 text-[11px]"
                    >
                      {t.recoveryDismissBanner}
                    </button>
                  </div>
                )}

                {pluginError !== null && (
                  <div
                    role="alert"
                    data-testid="kveria-plugin-error"
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-panel)",
                      borderColor: "var(--status-danger)",
                      color: "var(--status-danger)",
                    }}
                  >
                    <span>{pluginError}</span>
                    <button
                      type="button"
                      onClick={onDismissPluginBanner}
                      className="kveria-btn min-h-6 min-w-6 px-2 py-0.5 text-[11px]"
                      style={{ borderColor: "var(--status-danger)" }}
                    >
                      {t.recoveryDismissBanner}
                    </button>
                  </div>
                )}

                <div className="space-y-2.5">
                  {plugins.length === 0 && (
                    <p
                      data-testid="kveria-plugins-empty"
                      className="rounded-lg border px-3 py-4 text-center text-xs"
                      style={{
                        backgroundColor: "var(--surface-panel)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-muted)",
                      }}
                    >
                      {t.settingsPluginEmptyState}
                    </p>
                  )}
                  {plugins.map((plugin) => {
                    const status = resolvePluginActivationStatus(plugin);
                    const badgeMeta = getActivationStatusBadgeMeta(
                      status,
                      locale,
                    );
                    const needsConsent =
                      status === "consent_required" ||
                      status === "escalation_paused";
                    const newCapSet = new Set(
                      plugin.capabilityDiff?.newCapabilities ?? [],
                    );
                    return (
                      <article
                        key={plugin.id}
                        data-testid={`kveria-plugin-entry-${plugin.id}`}
                        className="space-y-2 rounded-lg border p-3"
                        style={{
                          backgroundColor: "var(--surface-panel)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{plugin.name}</span>
                            <span
                              className="rounded border px-1.5 py-0.5 text-[11px]"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              v{plugin.version}
                            </span>
                            <span
                              className="rounded border px-1.5 py-0.5 text-[11px]"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              {t.settingsPluginRuntimeLabel}: {plugin.runtime}
                            </span>
                            <span
                              className="rounded border px-1.5 py-0.5 text-[11px]"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              {t.settingsPluginLicenseLabel}: {plugin.license}
                            </span>
                            <span
                              data-testid={`kveria-plugin-status-${plugin.id}`}
                              data-plugin-status={status}
                              className="kveria-plugin-status-pill inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                            >
                              <span aria-hidden="true">{badgeMeta.icon}</span>
                              <span>{badgeMeta.label}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {needsConsent &&
                              onReviewPluginConsent !== undefined && (
                                <button
                                  type="button"
                                  data-testid={`kveria-plugin-review-consent-${plugin.id}`}
                                  onClick={() =>
                                    onReviewPluginConsent(plugin.id)
                                  }
                                  className="kveria-btn kveria-btn-primary min-h-7 px-2.5 py-1 text-xs font-semibold"
                                >
                                  {t.settingsPluginReviewConsentButton}
                                </button>
                              )}
                            {status === "error" &&
                              onRetryPlugin !== undefined && (
                                <button
                                  type="button"
                                  data-testid={`kveria-plugin-retry-${plugin.id}`}
                                  onClick={() => onRetryPlugin(plugin.id)}
                                  className="kveria-btn min-h-7 px-2.5 py-1 text-xs font-semibold"
                                  style={{
                                    borderColor: "var(--status-danger)",
                                  }}
                                >
                                  {t.settingsPluginRetryButton}
                                </button>
                              )}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={plugin.enabled}
                              aria-label={`${t.settingsPluginTogglePrefix}: ${plugin.name}`}
                              onClick={() => onTogglePlugin(plugin.id)}
                              className="min-h-7 min-w-12 rounded-full border px-2.5 py-1 text-xs font-semibold"
                              style={{
                                backgroundColor: plugin.enabled
                                  ? "var(--accent-primary)"
                                  : "var(--surface-elevated)",
                                borderColor: plugin.enabled
                                  ? "var(--accent-primary)"
                                  : "var(--border-subtle)",
                                color: plugin.enabled
                                  ? "var(--md-on-primary)"
                                  : "var(--text-primary)",
                              }}
                            >
                              {plugin.enabled
                                ? t.settingsStateOn
                                : t.settingsStateOff}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className="rounded border px-1.5 py-0.5 font-mono"
                            title={plugin.sha256}
                            style={{
                              backgroundColor: "var(--surface-code)",
                              borderColor: "var(--border-subtle)",
                            }}
                          >
                            {t.settingsPluginDigestLabel}:{" "}
                            {plugin.sha256.slice(0, 12)}
                          </span>
                          <span
                            data-fault-status={plugin.faultStatus}
                            className="rounded border px-1.5 py-0.5 font-medium"
                            style={{ borderColor: "var(--border-subtle)" }}
                          >
                            {getFaultStatusLabel(plugin.faultStatus, locale)}
                          </span>
                          {activeVaultId !== null &&
                            plugin.enabled &&
                            onTogglePluginVault !== undefined && (
                              <label
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5"
                                style={{ borderColor: "var(--border-subtle)" }}
                              >
                                <input
                                  type="checkbox"
                                  checked={plugin.vaultEnabled !== false}
                                  onChange={(event) =>
                                    onTogglePluginVault(
                                      plugin.id,
                                      event.target.checked,
                                    )
                                  }
                                />
                                <span>
                                  {t.settingsPluginVaultOverrideLabel}
                                </span>
                              </label>
                            )}
                        </div>

                        {status === "error" && plugin.error !== undefined && (
                          <p
                            role="alert"
                            data-testid={`kveria-plugin-error-${plugin.id}`}
                            className="rounded border px-2.5 py-1.5 text-[11px]"
                            style={{
                              backgroundColor: "var(--surface-canvas)",
                              borderColor: "var(--status-danger)",
                              color: "var(--status-danger)",
                            }}
                          >
                            {t.settingsPluginErrorPrefix}:{" "}
                            {plugin.error.message}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span style={{ color: "var(--text-muted)" }}>
                            {t.settingsPluginCapabilitiesLabel}:
                          </span>
                          {plugin.capabilities.map((cap) => {
                            const isNew = newCapSet.has(cap);
                            const plainDesc =
                              describePluginCapabilityPlainLanguage(
                                cap,
                                locale,
                                plugin.networkAllow,
                              );
                            return (
                              <span
                                key={cap}
                                title={cap}
                                className="rounded border px-1.5 py-0.5"
                                style={{
                                  backgroundColor: isNew
                                    ? "var(--surface-k5-highlight)"
                                    : "var(--surface-elevated)",
                                  borderColor: isNew
                                    ? "var(--border-k5-highlight)"
                                    : "var(--border-subtle)",
                                }}
                              >
                                {plainDesc}
                              </span>
                            );
                          })}
                        </div>

                        {activeContributions !== undefined &&
                          (() => {
                            const pluginViewers =
                              activeContributions.fileViewers.filter(
                                (item) => item.pluginId === plugin.id,
                              );
                            const pluginProviders =
                              activeContributions.llmProviders.filter(
                                (item) => item.pluginId === plugin.id,
                              );
                            const pluginIngestors =
                              activeContributions.ingestors.filter(
                                (item) => item.pluginId === plugin.id,
                              );
                            const pluginTools =
                              activeContributions.tools.filter(
                                (item) => item.pluginId === plugin.id,
                              );
                            if (
                              pluginViewers.length +
                                pluginProviders.length +
                                pluginIngestors.length +
                                pluginTools.length ===
                              0
                            ) {
                              return null;
                            }
                            return (
                              <div
                                data-testid={`kveria-plugin-contributions-${plugin.id}`}
                                className="flex flex-wrap items-center gap-1.5 text-[11px]"
                              >
                                <span style={{ color: "var(--text-muted)" }}>
                                  {t.settingsPluginContributesLabel}:
                                </span>
                                {pluginProviders.map((entry) => (
                                  <span
                                    key={`llm:${entry.provider.id}`}
                                    className="rounded border px-1.5 py-0.5"
                                    style={{
                                      backgroundColor:
                                        "var(--surface-elevated)",
                                      borderColor: "var(--border-subtle)",
                                    }}
                                  >
                                    LlmProvider · {entry.provider.label}
                                  </span>
                                ))}
                                {pluginViewers.map((entry) => (
                                  <span
                                    key={`viewer:${entry.viewer.id}`}
                                    className="rounded border px-1.5 py-0.5"
                                    style={{
                                      backgroundColor:
                                        "var(--surface-elevated)",
                                      borderColor: "var(--border-subtle)",
                                    }}
                                  >
                                    FileViewer ·{" "}
                                    {entry.viewer.extensions.join(", ")}
                                  </span>
                                ))}
                                {pluginIngestors.map((entry) => (
                                  <span
                                    key={`ing:${entry.ingestor.id}`}
                                    className="rounded border px-1.5 py-0.5"
                                    style={{
                                      backgroundColor:
                                        "var(--surface-elevated)",
                                      borderColor: "var(--border-subtle)",
                                    }}
                                  >
                                    Ingestor ·{" "}
                                    {entry.ingestor.extensions.join(", ")}
                                  </span>
                                ))}
                                {pluginTools.map((entry) => (
                                  <span
                                    key={`tool:${entry.tool.name}`}
                                    className="rounded border px-1.5 py-0.5"
                                    style={{
                                      backgroundColor:
                                        "var(--surface-elevated)",
                                      borderColor: "var(--border-subtle)",
                                    }}
                                  >
                                    Tool · {entry.tool.name}
                                  </span>
                                ))}
                              </div>
                            );
                          })()}
                      </article>
                    );
                  })}
                </div>

                <form
                  onSubmit={handleKvpkgSubmit}
                  className="space-y-2 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="font-semibold">
                    {t.settingsImportKvpkgHeading}
                  </div>
                  <label htmlFor={kvpkgInputId} className="block text-[11px]">
                    {t.settingsImportKvpkgPathLabel}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id={kvpkgInputId}
                      type="text"
                      value={kvpkgPathInput}
                      onChange={(event) =>
                        setKvpkgPathInput(event.target.value)
                      }
                      placeholder={t.settingsImportKvpkgPathPlaceholder}
                      className="min-h-8 min-w-48 flex-1 rounded-lg border px-2.5 py-1 text-xs"
                      style={{
                        backgroundColor: "var(--surface-canvas)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                    <button
                      type="submit"
                      className="kveria-btn kveria-btn-primary min-h-8 min-w-6 px-3.5 py-1 text-xs font-semibold"
                    >
                      {t.settingsImportKvpkgButton}
                    </button>
                    {hasNativeDialog && (
                      <button
                        type="button"
                        data-testid="kveria-kvpkg-native-browse"
                        onClick={() => {
                          void handleNativeKvpkgBrowse();
                        }}
                        className="kveria-btn min-h-8 px-3 py-1 text-xs"
                      >
                        {t.settingsImportKvpkgBrowseNative}
                      </button>
                    )}
                    <span className="kveria-file-picker-wrap inline-flex">
                      <label
                        htmlFor={kvpkgPickerId}
                        className="kveria-btn min-h-8 min-w-6 cursor-pointer px-3 py-1.5 text-xs"
                      >
                        {t.settingsImportKvpkgPickerLabel}
                      </label>
                      <input
                        id={kvpkgPickerId}
                        type="file"
                        accept=".kvpkg"
                        className="sr-only"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file !== undefined) {
                            const nativePath = (
                              file as File & { readonly path?: string }
                            ).path;
                            if (
                              typeof nativePath === "string" &&
                              nativePath.trim().length > 0
                            ) {
                              onImportKvpkg(nativePath);
                            } else if (hasNativeDialog) {
                              void handleNativeKvpkgBrowse();
                            } else {
                              onImportKvpkg(file.name);
                            }
                          }
                          event.target.value = "";
                        }}
                      />
                    </span>
                  </div>
                </form>
              </section>
            )}

            {/* Section 7: Hardware & Diagnostics */}
            {activeSection === "hardware" && (
              <section
                data-testid="kveria-settings-section-hardware"
                aria-label={t.settingsHardwareSection}
                className="kveria-card space-y-3 p-4"
              >
                <h2 className="text-sm font-semibold">
                  {t.settingsHardwareSection}
                </h2>

                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="space-y-0.5">
                    <label
                      htmlFor={hardwareSwitchId}
                      className="block font-semibold"
                    >
                      {t.settingsHardwareToggleLabel}
                    </label>
                    <p style={{ color: "var(--text-muted)" }}>
                      {t.settingsHardwareToggleDescription}
                    </p>
                  </div>
                  <button
                    id={hardwareSwitchId}
                    type="button"
                    role="switch"
                    data-testid="kveria-hardware-accel-switch"
                    aria-checked={hardwareAcceleration}
                    aria-label={t.settingsHardwareToggleLabel}
                    onClick={() =>
                      onToggleHardwareAcceleration(!hardwareAcceleration)
                    }
                    className="min-h-7 min-w-12 rounded-full border px-3 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: hardwareAcceleration
                        ? "var(--accent-primary)"
                        : "var(--surface-elevated)",
                      borderColor: hardwareAcceleration
                        ? "var(--accent-primary)"
                        : "var(--border-subtle)",
                      color: hardwareAcceleration
                        ? "var(--md-on-primary)"
                        : "var(--text-primary)",
                    }}
                  >
                    {hardwareAcceleration
                      ? t.settingsStateOn
                      : t.settingsStateOff}
                  </button>
                </div>

                {hardwareAccelerationRestartRequired && (
                  <p
                    role="status"
                    data-testid="kveria-hardware-restart-hint"
                    className="rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: "var(--surface-k5-highlight)",
                      borderColor: "var(--border-k5-highlight)",
                    }}
                  >
                    {t.settingsHardwareRestartHint}
                  </p>
                )}

                <div
                  data-testid="kveria-gpu-status-summary"
                  className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4"
                  style={{
                    backgroundColor: "var(--surface-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div>
                    <div style={{ color: "var(--text-muted)" }}>
                      {t.settingsGpuCompositingLabel}
                    </div>
                    <div className="font-mono font-semibold">
                      {gpuStatus?.compositing ??
                        (hardwareAcceleration
                          ? t.settingsGpuStateEnabled
                          : t.settingsGpuStateDisabled)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: "var(--text-muted)" }}>
                      {t.settingsGpuWebglLabel}
                    </div>
                    <div className="font-mono font-semibold">
                      {gpuStatus?.webgl ??
                        (hardwareAcceleration
                          ? t.settingsGpuStateEnabled
                          : t.settingsGpuStateDisabled)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: "var(--text-muted)" }}>
                      {t.settingsGpuVideoDecodeLabel}
                    </div>
                    <div className="font-mono font-semibold">
                      {gpuStatus?.videoDecode ??
                        (hardwareAcceleration
                          ? t.settingsGpuStateEnabled
                          : t.settingsGpuStateDisabled)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: "var(--text-muted)" }}>
                      {t.settingsGpuVulkanLabel}
                    </div>
                    <div className="font-mono font-semibold">
                      {gpuStatus?.vulkan ?? t.settingsGpuStateUnavailable}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p style={{ color: "var(--text-muted)" }}>
                    {t.settingsDoctorHint}
                  </p>
                  <button
                    type="button"
                    data-testid="kveria-settings-doctor-button"
                    onClick={onRunVaultDoctor}
                    className="kveria-btn kveria-btn-tonal px-3.5 py-1.5 text-xs font-semibold"
                  >
                    {t.settingsDoctorButton}
                  </button>
                </div>

                <McpStatusSection
                  locale={locale}
                  mcpStatus={mcpStatus}
                  loading={mcpStatusLoading}
                  error={mcpStatusError}
                  onRefresh={onRefreshMcpStatus}
                />
              </section>
            )}
          </div>
        </div>
      </dialog>
      <PluginConsentDialog
        plugin={pendingConsentPlugin}
        locale={locale}
        onApprove={(pluginId, capabilities) => {
          onApprovePluginConsent?.(pluginId, capabilities);
        }}
        onCancel={(pluginId) => {
          onCancelPluginConsent?.(pluginId);
        }}
      />
    </>
  );
}
