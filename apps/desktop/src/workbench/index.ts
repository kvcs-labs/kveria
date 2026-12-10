export {
  CommandPaletteDialog,
  type CommandPaletteActionItem,
  type CommandPaletteDialogProps,
} from "./CommandPaletteDialog.tsx";
export {
  ContextInspectorPanel,
  computeNoteStatistics,
  extractMarkdownHeadingOutline,
  type ContextInspectorPanelProps,
} from "./ContextInspectorPanel.tsx";
export {
  DEFAULT_PRIVACY_COST_SETTINGS,
  DEFAULT_WORKBENCH_DOCUMENT,
  DEMO_INSTALLED_PLUGINS,
  buildK5SpanFromQuote,
  countGroundedEvidenceCards,
  createDemoEvidenceCards,
  createDemoExplorerSources,
} from "./demo-data.ts";
export {
  sanitizeUserErrorMessage,
  type KnownUserErrorCode,
} from "./error-sanitizer.ts";
export {
  EvidenceInspector,
  type EvidenceInspectorProps,
} from "./EvidenceInspector.tsx";
export {
  WORKBENCH_I18N_DICTIONARY,
  getWorkbenchTranslations,
  type WorkbenchTranslationCatalog,
} from "./i18n.ts";
export {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCommand,
  IconCpu,
  IconEdit,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconImage,
  IconInspector,
  IconKeyboard,
  IconPalette,
  IconPlug,
  IconPlus,
  IconSave,
  IconSearch,
  IconSettings,
  IconShield,
  IconSidebar,
  IconTerminal,
  type IconProps,
} from "./Icons.tsx";
export { RecoveryBar, type RecoveryBarProps } from "./RecoveryBar.tsx";
export { SettingsDialog, type SettingsDialogProps } from "./SettingsDialog.tsx";
export { getKveriaBridge } from "./types.ts";
export type {
  AgentRuntimePreference,
  DroppedFileEntry,
  EvidenceCard,
  EvidenceFilter,
  EvidenceStatus,
  EvidenceTargetKind,
  ExplorerNodeKind,
  ExplorerSourceStatus,
  GpuStatusSummary,
  InstalledPluginEntry,
  KveriaRendererBridge,
  NoteHeadingOutlineItem,
  PluginFaultStatus,
  PluginLicenseKind,
  PluginRuntimeKind,
  PrivacyCostSettings,
  RecoveryActionId,
  SettingsSectionId,
  VaultExplorerNode,
} from "./types.ts";
export {
  VaultExplorer,
  filterExplorerTree,
  inferExplorerKindFromName,
  type VaultExplorerProps,
} from "./VaultExplorer.tsx";
