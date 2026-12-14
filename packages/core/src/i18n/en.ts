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
    "Kveria launches with zero pre-created profile files. Select your preferred language to translate the setup guide and workbench.",
  onboardingLanguageEnLabel: "English (en)",
  onboardingLanguageZhCnLabel: "Simplified Chinese (zh-CN)",
  onboardingStepThemeTitle: "Select your visual theme",
  onboardingStepThemeBody:
    "Your theme preference applies immediately and is saved into your default profile once setup completes.",
  onboardingThemeSystem: "Follow System",
  onboardingThemeLight: "Light Paper",
  onboardingThemeDark: "Dark Graphite",
  onboardingStepVaultTourTitle: "Meet Kveria Vaults & Evidence-First AI",
  onboardingStepVaultTourBody:
    "A Vault unifies scattered source folders through a single manifest without duplicating your files on disk.",
  onboardingVaultBulletCentralized:
    "Multi-directory references keep project folders untouched while organizing knowledge in one place.",
  onboardingVaultBulletEvidence:
    "KVCS & QCCE verify every claim with immutable source spans, quote hashes, and commit horizons.",
  onboardingVaultBulletSandbox:
    "All plugins, custom providers, and agent terminals run inside a 6-layer capability lattice.",
  onboardingStepFinishTitle: "Initialize Default Profile",
  onboardingStepFinishBody:
    "You will start in a clean empty workspace so nothing clutters your disk. You can open an existing Vault or generate a Quickstart Vault now.",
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
