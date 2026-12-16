/** Supported UI and manual locale identifiers. */
export type LocaleId = "en" | "zh-CN";

/** Complete strongly typed message catalog required by every locale. */
export interface TranslationCatalog {
  readonly appTitle: string;
  readonly onboardingDialogLabel: string;
  readonly onboardingStepLanguageTitle: string;
  readonly onboardingStepLanguageBody: string;
  readonly onboardingLanguageEnLabel: string;
  readonly onboardingLanguageZhCnLabel: string;
  readonly onboardingStepThemeTitle: string;
  readonly onboardingStepThemeBody: string;
  readonly onboardingThemeSystem: string;
  readonly onboardingThemeLight: string;
  readonly onboardingThemeDark: string;
  readonly onboardingThemeObsidian: string;
  readonly onboardingThemeMidnight: string;
  readonly onboardingThemeSepia: string;
  readonly onboardingThemeRose: string;
  readonly onboardingThemeNord: string;
  readonly onboardingThemeTokyoNight: string;
  readonly onboardingThemeGruvbox: string;
  readonly onboardingThemeCatppuccin: string;
  readonly onboardingThemeSolarized: string;
  readonly onboardingThemeEverforest: string;
  readonly onboardingStepVaultTourTitle: string;
  readonly onboardingStepVaultTourBody: string;
  readonly onboardingVaultBulletCentralized: string;
  readonly onboardingVaultBulletEvidence: string;
  readonly onboardingVaultBulletSandbox: string;
  readonly onboardingStepFinishTitle: string;
  readonly onboardingStepFinishBody: string;
  readonly onboardingCreateQuickstartVault: string;
  readonly onboardingStartEmpty: string;
  readonly onboardingNextButton: string;
  readonly onboardingBackButton: string;
  readonly workbenchEmptyTitle: string;
  readonly workbenchEmptyBody: string;
  readonly workbenchCreateQuickstartButton: string;
  readonly workbenchOpenVaultButton: string;
  readonly workbenchSidebarTitle: string;
  readonly workbenchTabNotes: string;
  readonly workbenchTabEvidence: string;
  readonly workbenchTabAgents: string;
  readonly workbenchCommandPaletteHint: string;
  readonly workbenchVimInactive: string;
  readonly workbenchVimActive: string;
  readonly workbenchVimPromptPlaceholder: string;
  readonly workbenchVimActivateButton: string;
  readonly workbenchVimRejectedHint: string;
  readonly workbenchQcceBadge: string;
  readonly workbenchAgentTerminalToggle: string;
  readonly workbenchAgentTerminalTitle: string;
  readonly workbenchAgentTerminalSubtitle: string;
  readonly securityPermissionPromptTitle: string;
  readonly securityLayerBlocked: string;
  readonly coverageL0IndexedBadge: string;
  readonly coverageL0IndexedMessage: string;
  readonly coverageL1PartialBadge: string;
  readonly coverageL1PartialMessage: string;
  readonly coverageL1CompleteBadge: string;
  readonly coverageL1CompleteMessage: string;
  readonly coverageQueryUnextractedMessage: string;
}

/** English (`en`) baseline translation catalog. */
export const EN_CATALOG: TranslationCatalog = {
  appTitle: "Kveria Workbench",
  onboardingDialogLabel: "Kveria First-Launch Setup",
  onboardingStepLanguageTitle: "Choose your interface language",
  onboardingStepLanguageBody:
    "Pick a language to get started. You can always switch it later in Settings.",
  onboardingLanguageEnLabel: "English (en)",
  onboardingLanguageZhCnLabel: "Simplified Chinese (zh-CN)",
  onboardingStepThemeTitle: "Select your visual theme",
  onboardingStepThemeBody:
    "Pick a look that feels comfortable on your eyes, and customize your avatar if you'd like.",
  onboardingThemeSystem: "Follow System",
  onboardingThemeLight: "Light Paper",
  onboardingThemeDark: "Dark Graphite",
  onboardingThemeObsidian: "Obsidian Violet",
  onboardingThemeMidnight: "Midnight Ocean",
  onboardingThemeSepia: "Warm Sepia",
  onboardingThemeRose: "Rose Quartz",
  onboardingThemeNord: "Nord Frost",
  onboardingThemeTokyoNight: "Tokyo Night",
  onboardingThemeGruvbox: "Gruvbox Warm",
  onboardingThemeCatppuccin: "Catppuccin Mocha",
  onboardingThemeSolarized: "Solarized Light",
  onboardingThemeEverforest: "Everforest Pine",
  onboardingStepVaultTourTitle: "How Your Vault Works",
  onboardingStepVaultTourBody:
    "A Vault brings folders from anywhere on your computer into one workspace—without moving or copying your files.",
  onboardingVaultBulletCentralized:
    "Keep your existing folders untouched while viewing and organizing all your notes in one place.",
  onboardingVaultBulletEvidence:
    "Every AI answer links straight back to the exact quote and page in your notes, making every detail easy to check.",
  onboardingVaultBulletSandbox:
    "Your notes stay private on your device, with clear permission controls for add-ons and tools.",
  onboardingStepFinishTitle: "You're Ready to Go",
  onboardingStepFinishBody:
    "Start with a clean blank workspace, pick a local folder, or open a Quickstart Vault with sample notes.",
  onboardingCreateQuickstartVault: "Create Quickstart Vault",
  onboardingStartEmpty: "Enter Empty Workspace",
  onboardingNextButton: "Continue",
  onboardingBackButton: "Back",
  workbenchEmptyTitle: "No Vault Open",
  workbenchEmptyBody:
    "Your default profile ({profileDir}) is ready. Open a Vault manifest or create a Quickstart Vault to inspect source spans.",
  workbenchCreateQuickstartButton: "New Quickstart Vault",
  workbenchOpenVaultButton: "Open Vault Manifest",
  workbenchSidebarTitle: "Vault Explorer",
  workbenchTabNotes: "Knowledge View",
  workbenchTabEvidence: "QCCE Evidence",
  workbenchTabAgents: "Agent Multiplexer",
  workbenchCommandPaletteHint: "Command Palette ({shortcut})",
  workbenchVimInactive: "Vim Preview: Standard Mode",
  workbenchVimActive: "Vim Preview: Modal Active",
  workbenchVimPromptPlaceholder: "Type :vim on or :set vim to enable",
  workbenchVimActivateButton: "Run Command",
  workbenchVimRejectedHint:
    "Explicit Vim activation requires :vim on or :set vim.",
  workbenchQcceBadge: "QCCE Verified · {count} grounded cards",
  workbenchAgentTerminalToggle: "Agent PTY Drawer",
  workbenchAgentTerminalTitle:
    "Agent Terminal Multiplexer (xterm.js + node-pty)",
  workbenchAgentTerminalSubtitle:
    "Inspect live peer agents, CarryCtx worktrees, and sandboxed shell streams.",
  securityPermissionPromptTitle: "Capability Approval Required: {capability}",
  securityLayerBlocked: "Blocked at lattice layer: {layer}",
  coverageL0IndexedBadge: "L0 Indexed · {l0Count} docs ($0)",
  coverageL0IndexedMessage:
    "Keyword and path index only ({l0Count} indexed, 0 of {l1EligibleCount} L1-eligible documents extracted, {excludedCount} raw code/spreadsheet files excluded by default). Semantic graph answers may miss unextracted links.",
  coverageL1PartialBadge: "L1 Partial · {l1Count}/{l1EligibleCount} extracted",
  coverageL1PartialMessage:
    "Partial semantic extraction: {l1Count} of {l1EligibleCount} L1-eligible documents extracted ({pendingL1Count} pending, {excludedCount} raw code/spreadsheet files excluded by default).",
  coverageL1CompleteBadge:
    "L1 Complete · {l1Count}/{l1EligibleCount} extracted",
  coverageL1CompleteMessage:
    "Semantic extraction complete across {l1Count} of {l1EligibleCount} L1-eligible documents ({excludedCount} raw code/spreadsheet files remain L0-indexed by default).",
  coverageQueryUnextractedMessage:
    "Keyword match only ({unextractedHitCount} matching documents not L1-extracted yet; semantic graph may be incomplete).",
};
