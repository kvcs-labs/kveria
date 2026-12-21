export { AgentChatPanel, type AgentChatPanelProps } from "./AgentChatPanel.tsx";
export {
  CommandPaletteDialog,
  type CommandPaletteActionItem,
  type CommandPaletteDialogProps,
} from "./CommandPaletteDialog.tsx";
export {
  ContextInspectorPanel,
  type ContextInspectorPanelProps,
} from "./ContextInspectorPanel.tsx";
export {
  DocumentInspectorPanel,
  buildDocumentProperties,
  computeDocumentBacklinks,
  computeNoteStatistics,
  extractMarkdownHeadingOutline,
  type DocumentBacklinkItem,
  type DocumentInspectorPanelProps,
  type DocumentInspectorTabId,
  type DocumentPropertiesSummary,
} from "./DocumentInspectorPanel.tsx";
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
  FileTypeIcon,
  classifyFileKind,
  extractFileExtension,
  type FileKind,
  type FileTypeIconProps,
} from "./FileTypeIcon.tsx";
export { ThemePicker, type ThemePickerProps } from "./ThemePicker.tsx";
export {
  PluginThemePicker,
  type PluginThemePickerLabels,
  type PluginThemePickerProps,
} from "./PluginThemePicker.tsx";
export {
  EvidenceCardListItem,
  EvidenceInspector,
  type EvidenceCardListItemProps,
  type EvidenceInspectorProps,
} from "./EvidenceInspector.tsx";
export {
  QcceEvidenceControls,
  getEvidenceStatusLabel,
  type QcceEvidenceControlsProps,
} from "./QcceEvidenceControls.tsx";
export {
  L1ExtractionConsentDialog,
  type L1ExtractionConsentDialogProps,
} from "./L1ExtractionConsentDialog.tsx";
export {
  InlineL1ExtractionPrompt,
  type InlineL1ExtractionPromptProps,
} from "./InlineL1ExtractionPrompt.tsx";
export {
  IconBookOpen,
  IconBoxes,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconCommand,
  IconCpu,
  IconCrosshair,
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
  IconMoreHorizontal,
  IconNetwork,
  IconPalette,
  IconPin,
  IconPlug,
  IconPlus,
  IconRefresh,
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
  IconWindowMaximize,
  IconWorkflow,
  IconWindowMinimize,
  IconWindowRestore,
  IconZoomIn,
  IconZoomOut,
  type IconProps,
} from "./Icons.tsx";
export {
  MapFoldersDialog,
  formatManifestRootHint,
  type MapFoldersDialogProps,
} from "./MapFoldersDialog.tsx";
export {
  MAX_RENDERED_DIFF_LINES,
  NoteSyncBanner,
  computeLineDiff,
  type ConflictDiffLineEntry,
  type ConflictDiffLineKind,
  type NoteSyncBannerProps,
} from "./NoteSyncBanner.tsx";
export { RecoveryBar, type RecoveryBarProps } from "./RecoveryBar.tsx";
export {
  PluginConsentDialog,
  type PluginConsentDialogProps,
} from "./PluginConsentDialog.tsx";
export {
  PluginCustomPanelViewer,
  type PluginCustomPanelViewerProps,
} from "./PluginCustomPanelViewer.tsx";
export {
  CORE_WORKBENCH_MEDIA_EXTENSIONS,
  CORE_WORKBENCH_TEXT_EXTENSIONS,
  extractFileExtensionLower,
  resolvePluginViewerTarget,
  type PluginViewerResolution,
} from "./plugin-viewer-helpers.ts";
export { SettingsDialog, type SettingsDialogProps } from "./SettingsDialog.tsx";
export {
  McpStatusSection,
  type McpStatusSectionProps,
} from "./McpStatusSection.tsx";
export {
  GraphCanvasSettingsSection,
  graphConfigColorToCssPreview,
  type GraphCanvasSettingsSectionProps,
} from "./GraphCanvasSettingsSection.tsx";
export {
  VaultGrepDialog,
  type VaultGrepDialogProps,
} from "./VaultGrepDialog.tsx";
export {
  renderGrepLineHighlight,
  renderHighlightedPositions,
} from "./fuzzy-highlight.tsx";
export {
  KVERIA_EXPLORER_ITEM_DRAG_MIME,
  KVERIA_PANEL_DRAG_MIME,
  VaultExplorer,
  filterExplorerTree,
  inferExplorerKindFromName,
  type VaultExplorerProps,
} from "./VaultExplorer.tsx";
export {
  DropImportStatusBanner,
  ExternalDropOverlay,
  ExternalDropTracker,
  MAX_BROWSER_READ_BYTES,
  buildDropImportSuccessMessage,
  dispatchDroppedFiles,
  extractDroppedFiles,
  isExternalFileDrag,
  isInternalKveriaDrag,
  localizeDropImportBridgeError,
  readLegacyDroppedEntries,
  resolveDroppedFileEntries,
  summarizeDropImportErrors,
  useExternalFileDrop,
  type DropDataTransferLike,
  type DropImportStatusBannerProps,
  type DropImportStoreActions,
  type DropTrackerTransition,
  type ExternalDropOverlayProps,
  type ExternalFileDropController,
  type UseExternalFileDropOptions,
} from "./drop-import.tsx";
export {
  LinkUpdateToastBanner,
  VaultFileOpsDialogs,
  type LinkUpdateToastBannerProps,
  type VaultFileOpsDialogsProps,
} from "./VaultFileOpsDialogs.tsx";
export {
  configureWorkbenchUiHost,
  getWorkbenchUiBridge,
  openWorkbenchUiExternalUrl,
  type WorkbenchUiHost,
} from "./host.ts";
