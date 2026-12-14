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
  ACCENT_SEED_LIST,
  AccentColorPalette,
  EMOJI_GROUP_LIST,
  EmojiAvatarPicker,
  MAX_AVATAR_DIMENSION_PX,
  MAX_AVATAR_OUTPUT_BYTES,
  MAX_AVATAR_UPLOAD_BYTES,
  ProfileAvatarBadge,
  compressRasterImageFile,
  estimateDataUrlDecodedBytes,
  searchOfflineEmojis,
  type AccentColorPaletteProps,
  type EmojiAvatarPickerProps,
  type ImageCompressionDeps,
  type ImageCompressionResult,
  type LoadedImageDimensions,
  type OfflineEmojiEntry,
  type OffscreenCanvasLike,
  type ProfileAvatarBadgeProps,
} from "./EmojiAvatarPicker.tsx";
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
  IconBookOpen,
  IconBoxes,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconCommand,
  IconCpu,
  IconEdit,
  IconExternalWindow,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconImage,
  IconInspector,
  IconKeyboard,
  IconLayers,
  IconListTree,
  IconMaximize,
  IconMinimize,
  IconNetwork,
  IconPalette,
  IconPlug,
  IconPlus,
  IconSave,
  IconSearch,
  IconSettings,
  IconShield,
  IconSidebar,
  IconSmile,
  IconSparkles,
  IconSplitHorizontal,
  IconSplitVertical,
  IconTag,
  IconTerminal,
  IconTrash,
  IconUndo,
  IconUpload,
  type IconProps,
} from "./Icons.tsx";
export { RecoveryBar, type RecoveryBarProps } from "./RecoveryBar.tsx";
export { SettingsDialog, type SettingsDialogProps } from "./SettingsDialog.tsx";
export {
  VaultGrepDialog,
  type VaultGrepDialogProps,
} from "./VaultGrepDialog.tsx";
export {
  renderGrepLineHighlight,
  renderHighlightedPositions,
} from "./fuzzy-highlight.tsx";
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
  KVERIA_PANEL_DRAG_MIME,
  VaultExplorer,
  filterExplorerTree,
  inferExplorerKindFromName,
  type VaultExplorerProps,
} from "./VaultExplorer.tsx";
export {
  KnowledgeGraphModel,
  MemoryDataSource,
  VaultGraphView,
  buildVaultKnowledgeGraphData,
  computeDeterministic2dGraphLayout,
  detectWebGLSupport,
  type PositionedGraphEdge,
  type PositionedGraphNode,
  type VaultGraphViewProps,
} from "./VaultGraphView.tsx";
