import type { LocaleId } from "@kveria/core";
import type {
  LlmProviderPresetHintKey,
  LlmProviderPresetId,
} from "./provider-presets.ts";

/** Complete bilingual UI catalog for the Kveria workbench UX surface. */
export interface WorkbenchTranslationCatalog {
  readonly explorerSectionLabel: string;
  readonly explorerSearchLabel: string;
  readonly explorerSearchPlaceholder: string;
  readonly explorerDropzoneLabel: string;
  readonly explorerDropzoneHint: string;
  readonly explorerAddButton: string;
  readonly explorerManualPathLabel: string;
  readonly explorerManualPathPlaceholder: string;
  readonly explorerManualSubmit: string;
  readonly explorerManualCancel: string;
  readonly explorerFilePickerLabel: string;
  readonly explorerNoMatches: string;
  readonly explorerExpandFolder: string;
  readonly explorerCollapseFolder: string;
  readonly explorerNewNoteButton: string;
  readonly explorerNewFileButton: string;
  readonly explorerNewFolderButton: string;
  readonly explorerQuickUntitledButton: string;
  readonly explorerOpenVaultButton: string;
  readonly explorerNewNoteLabel: string;
  readonly explorerNewNotePlaceholder: string;
  readonly explorerNewFileLabel: string;
  readonly explorerNewFilePlaceholder: string;
  readonly explorerNewFolderLabel: string;
  readonly explorerNewFolderPlaceholder: string;
  readonly explorerCreateSubmit: string;
  readonly explorerRenameAction: string;
  readonly explorerRenameInputLabel: string;
  readonly explorerRenameEmptyError: string;
  readonly explorerRenameInvalidCharsError: string;
  readonly explorerRenameCollisionError: string;
  readonly explorerAttachAccessLegend: string;
  readonly explorerAttachAccessReadWrite: string;
  readonly explorerAttachAccessReadWriteHint: string;
  readonly explorerAttachAccessReadOnly: string;
  readonly explorerAttachAccessReadOnlyHint: string;
  readonly explorerAttachBrowseFolderButton: string;
  readonly explorerReadOnlyBadge: string;
  readonly explorerPlacementLabel: string;
  readonly explorerPlacementActiveFolder: string;
  readonly explorerPlacementAlwaysDefault: string;
  readonly explorerGroupAutoAttachHint: string;
  readonly explorerClusterNewNoteButton: string;
  readonly explorerCreationWarningGlobHidden: string;
  readonly explorerCreationWarningReadOnlyFallback: string;
  readonly explorerCreationWarningLocationLabel: string;
  readonly explorerMoreActionsLabel: string;
  readonly explorerContextMenuLabel: string;
  readonly explorerDetachSourceAction: string;
  readonly explorerDetachSourceLastTooltip: string;
  readonly explorerTrashItemAction: string;
  readonly explorerTrashReadOnlyTooltip: string;
  readonly explorerRemoveFromGroupAction: string;
  readonly explorerNotificationsRegionLabel: string;
  readonly explorerLinkToastRenamedTitle: string;
  readonly explorerLinkToastMovedTitle: string;
  readonly explorerLinkToastCopiedTitle: string;
  readonly explorerLinkToastSummary: string;
  readonly explorerLinkToastZeroSummary: string;
  readonly explorerLinkToastReadOnlySkipped: string;
  readonly explorerLinkToastCloseButton: string;
  readonly explorerTrashDialogTitle: string;
  readonly explorerTrashNonEmptyBody: string;
  readonly explorerTrashUnavailableTitle: string;
  readonly explorerTrashUnavailableBody: string;
  readonly explorerTrashConfirmButton: string;
  readonly explorerTrashPermanentButton: string;
  readonly explorerDetachDialogTitle: string;
  readonly explorerDetachDialogBody: string;
  readonly explorerDetachConfirmButton: string;
  readonly explorerCrossMoveDialogTitle: string;
  readonly explorerCrossMoveDialogBody: string;
  readonly explorerCrossMoveReadOnlyNote: string;
  readonly explorerCrossMoveMoveButton: string;
  readonly explorerCrossMoveCopyButton: string;
  readonly explorerLinkPromptDialogTitle: string;
  readonly explorerLinkPromptDialogBody: string;
  readonly explorerLinkPromptReadOnlyNote: string;
  readonly explorerLinkPromptUpdateButton: string;
  readonly explorerLinkPromptSkipButton: string;
  readonly settingsVaultPlacementLegend: string;
  readonly settingsVaultPlacementActiveFolder: string;
  readonly settingsVaultPlacementActiveFolderHint: string;
  readonly settingsVaultPlacementAlwaysDefault: string;
  readonly settingsVaultPlacementAlwaysDefaultHint: string;
  readonly settingsVaultDefaultSourceLabel: string;
  readonly settingsLinkUpdatePolicyLabel: string;
  readonly settingsLinkUpdatePolicyAlways: string;
  readonly settingsLinkUpdatePolicyAsk: string;
  readonly settingsLinkUpdatePolicyNever: string;
  readonly settingsLinkUpdatePolicyHint: string;
  readonly statusSynced: string;
  readonly statusRelocated: string;
  readonly statusMissing: string;
  readonly statusStale: string;
  readonly statusOffline: string;
  readonly locateMovedFolder: string;
  readonly mapFoldersDialogTitle: string;
  readonly mapFoldersDialogSubtitle: string;
  readonly mapFoldersUnresolvedSection: string;
  readonly mapFoldersManagedSection: string;
  readonly mapFoldersEmptyReady: string;
  readonly mapFoldersStateUnmapped: string;
  readonly mapFoldersStateMissing: string;
  readonly mapFoldersStateOffline: string;
  readonly mapFoldersStateMapped: string;
  readonly mapFoldersStateResolved: string;
  readonly mapFoldersManifestHintLabel: string;
  readonly mapFoldersLocalOverrideLabel: string;
  readonly mapFoldersLocateButton: string;
  readonly mapFoldersChangeButton: string;
  readonly mapFoldersKeepOfflineButton: string;
  readonly mapFoldersKeepAllOfflineButton: string;
  readonly mapFoldersClearOverrideButton: string;
  readonly mapFoldersDoneButton: string;
  readonly mapFoldersOpenButton: string;
  readonly mapFoldersManageButton: string;
  readonly mapFoldersDeviceNote: string;
  readonly commandCmdMapFolders: string;
  readonly evidenceSectionTitle: string;
  readonly evidenceSectionSubtitle: string;
  readonly evidenceFilterAriaLabel: string;
  readonly evidenceFilterAll: string;
  readonly evidenceFilterGrounded: string;
  readonly evidenceFilterRelocated: string;
  readonly evidenceFilterStale: string;
  readonly evidenceStatusGrounded: string;
  readonly evidenceStatusRelocated: string;
  readonly evidenceStatusStale: string;
  readonly evidenceHashLabel: string;
  readonly evidenceMovedFromPrefix: string;
  readonly evidenceTargetNote: string;
  readonly evidenceTargetVisual: string;
  readonly evidenceJumpActionPrefix: string;
  readonly evidenceStaleGuidance: string;
  readonly evidenceRelocatedGuidance: string;
  readonly evidenceEmptyFilter: string;
  readonly evidenceVerifyInlineButton: string;
  readonly evidenceLocateInlineButton: string;
  readonly recoveryRegionLabel: string;
  readonly recoveryHeading: string;
  readonly recoveryLocateFolderButton: string;
  readonly recoveryRebuildCacheButton: string;
  readonly recoveryVerifyCitationsButton: string;
  readonly recoveryDismissBanner: string;
  readonly recoveryLocateSuccess: string;
  readonly recoveryCacheRebuilt: string;
  readonly recoveryCitationsVerifiedOk: string;
  readonly recoveryCitationsStaleDetected: string;
  readonly settingsOpenButton: string;
  readonly settingsAirGapHeaderBadge: string;
  readonly settingsDialogTitle: string;
  readonly settingsCloseButton: string;
  readonly settingsNavAriaLabel: string;
  readonly settingsNavAppearance: string;
  readonly settingsNavEditor: string;
  readonly settingsNavHotkeys: string;
  readonly settingsNavPrivacy: string;
  readonly settingsNavPlugins: string;
  readonly settingsNavHardware: string;
  readonly settingsNavProviders: string;
  readonly settingsProvidersSection: string;
  readonly settingsProvidersIntro: string;
  readonly settingsProvidersAirGapNotice: string;
  readonly settingsActiveProviderLabel: string;
  readonly settingsActiveProviderNone: string;
  readonly settingsProviderListHeading: string;
  readonly settingsProviderEmptyState: string;
  readonly settingsProviderActiveBadge: string;
  readonly settingsProviderKindLabel: string;
  readonly settingsProviderKindBuiltin: string;
  readonly settingsProviderKindPlugin: string;
  readonly settingsProviderIdLabel: string;
  readonly settingsProviderIdPlaceholder: string;
  readonly settingsProviderLabelLabel: string;
  readonly settingsProviderLabelPlaceholder: string;
  readonly settingsProviderEndpointLabel: string;
  readonly settingsProviderEndpointPlaceholder: string;
  readonly settingsProviderModelLabel: string;
  readonly settingsProviderModelPlaceholder: string;
  readonly settingsProviderTierLabel: string;
  readonly settingsProviderTierLocal: string;
  readonly settingsProviderTierIntranet: string;
  readonly settingsProviderTierCloud: string;
  readonly settingsProviderTierInvalid: string;
  readonly settingsProviderCredentialRefLabel: string;
  readonly settingsProviderCredentialRefPlaceholder: string;
  readonly settingsProviderCredentialMissing: string;
  readonly settingsProviderCredentialStored: string;
  readonly settingsProviderCredentialUnconfigured: string;
  readonly settingsProviderSecretLabel: string;
  readonly settingsProviderSecretPlaceholder: string;
  readonly settingsProviderSecretHint: string;
  readonly settingsProviderStoreCredentialButton: string;
  readonly settingsProviderCredentialDeleteButton: string;
  readonly settingsProviderAddButton: string;
  readonly settingsProviderEditButton: string;
  readonly settingsProviderRemoveButton: string;
  readonly settingsProviderSetActiveButton: string;
  readonly settingsProviderSaveButton: string;
  readonly settingsProviderCancelButton: string;
  readonly settingsProviderFormAddTitle: string;
  readonly settingsProviderFormEditTitle: string;
  readonly settingsProviderSavedNotice: string;
  readonly settingsProviderRemovedNotice: string;
  readonly settingsProviderActiveNotice: string;
  readonly settingsProviderCredentialStoredNotice: string;
  readonly settingsProviderCredentialDeletedNotice: string;
  readonly settingsProviderErrorDuplicateId: string;
  readonly settingsProviderErrorIdRequired: string;
  readonly settingsProviderErrorInvalidId: string;
  readonly settingsProviderErrorModelRequired: string;
  readonly settingsProviderErrorEndpointRequired: string;
  readonly settingsProviderErrorInvalidUrl: string;
  readonly settingsProviderErrorUnsupportedScheme: string;
  readonly settingsProviderErrorEmbeddedCredentials: string;
  readonly settingsProviderErrorCredentialRefInvalid: string;
  readonly settingsProviderErrorAirGapBlocked: string;
  readonly settingsProviderErrorAirGapActiveBlocked: string;
  readonly settingsProviderErrorSaveFailed: string;
  readonly settingsProviderErrorKeychainUnavailable: string;
  readonly settingsProviderErrorSecretRequired: string;
  readonly settingsPluginProvidersHeading: string;
  readonly settingsPluginProvidersEmpty: string;
  readonly settingsPluginProvidersPendingHint: string;
  readonly settingsPluginProviderAddButton: string;
  readonly settingsPluginProviderStateLabel: string;
  readonly settingsPluginProviderOfflineBadge: string;
  readonly settingsProviderPluginConsentHint: string;
  readonly settingsProviderPresetLabel: string;
  readonly settingsProviderPresetCustom: string;
  readonly settingsProviderPresetCategoryPopular: string;
  readonly settingsProviderPresetCategoryGateway: string;
  readonly settingsProviderPresetCategoryChina: string;
  readonly settingsProviderPresetCategoryLocal: string;
  readonly settingsProviderPresetCategoryEnterprise: string;
  readonly settingsProviderPresetLabelOpenai: string;
  readonly settingsProviderPresetLabelOpenrouter: string;
  readonly settingsProviderPresetLabelOpencodeZen: string;
  readonly settingsProviderPresetLabelSiliconflowCn: string;
  readonly settingsProviderPresetLabelSiliconflowGlobal: string;
  readonly settingsProviderPresetLabelDashscope: string;
  readonly settingsProviderPresetLabelMoonshotKimi: string;
  readonly settingsProviderPresetLabelZhipuGlm: string;
  readonly settingsProviderPresetLabelDeepseek: string;
  readonly settingsProviderPresetLabelGroq: string;
  readonly settingsProviderPresetLabelMistral: string;
  readonly settingsProviderPresetLabelXai: string;
  readonly settingsProviderPresetLabelTogetherAi: string;
  readonly settingsProviderPresetLabelFireworksAi: string;
  readonly settingsProviderPresetLabelCerebras: string;
  readonly settingsProviderPresetLabelNvidiaNim: string;
  readonly settingsProviderPresetLabelOllamaCloud: string;
  readonly settingsProviderPresetLabelLocalOllama: string;
  readonly settingsProviderPresetLabelLmStudio: string;
  readonly settingsProviderPresetLabelVllmIntranet: string;
  readonly settingsProviderPresetLabelAwsBedrock: string;
  readonly settingsProviderPresetLabelGoogleVertex: string;
  readonly settingsProviderPresetLabelAzureAiFoundry: string;
  readonly settingsProviderPresetHintApiKey: string;
  readonly settingsProviderPresetHintOpenrouter: string;
  readonly settingsProviderPresetHintLocalNoKey: string;
  readonly settingsProviderPresetHintBedrockRegion: string;
  readonly settingsProviderPresetHintVertexProject: string;
  readonly settingsProviderPresetHintAzureResource: string;
  readonly settingsAppearanceSection: string;
  readonly settingsNavGraph: string;
  readonly settingsGraphSection: string;
  readonly settingsGraphIntro: string;
  readonly settingsGraphResetAll: string;
  readonly settingsGraphResetGraph: string;
  readonly settingsGraphResetCanvas: string;
  readonly settingsGraphPreviewLabel: string;
  readonly settingsGraphPreviewSummary: string;
  readonly settingsGraphColorHint: string;
  readonly settingsGraphColorInvalid: string;
  readonly settingsGraphValueRange: string;
  readonly settingsGraphValueInvalid: string;
  readonly settingsGraphNodeHeading: string;
  readonly settingsGraphEdgeHeading: string;
  readonly settingsGraphClusterHeading: string;
  readonly settingsGraphPhysicsHeading: string;
  readonly settingsGraphBackgroundHeading: string;
  readonly settingsGraphCanvasHeading: string;
  readonly settingsGraphPresetLabel: string;
  readonly settingsGraphPresetBalanced: string;
  readonly settingsGraphPresetCompact: string;
  readonly settingsGraphPresetSpacious: string;
  readonly settingsGraphPresetCalm: string;
  readonly settingsGraphPresetCustom: string;
  readonly settingsGraphColorNodeDocument: string;
  readonly settingsGraphColorNodeEvidence: string;
  readonly settingsGraphColorNodeEntity: string;
  readonly settingsGraphColorNodeTag: string;
  readonly settingsGraphColorNodeSelection: string;
  readonly settingsGraphColorNodeHighlight: string;
  readonly settingsGraphColorEdgeDocLink: string;
  readonly settingsGraphColorEdgeCitation: string;
  readonly settingsGraphColorEdgeAssertion: string;
  readonly settingsGraphColorEdgeIdentityLink: string;
  readonly settingsGraphColorEdgeTag: string;
  readonly settingsGraphColorEdgeValid: string;
  readonly settingsGraphColorEdgeNeedsReview: string;
  readonly settingsGraphColorEdgeInvalidated: string;
  readonly settingsGraphColorEdgeHighlight: string;
  readonly settingsGraphColorClusterFolder: string;
  readonly settingsGraphColorClusterFileGroup: string;
  readonly settingsGraphColorClusterDefault: string;
  readonly settingsGraphColorLabelDefault: string;
  readonly settingsGraphColorLabelMuted: string;
  readonly settingsGraphColorLabelCluster: string;
  readonly settingsGraphColorLabelEdge: string;
  readonly settingsGraphNodeL0Size: string;
  readonly settingsGraphNodeL1Size: string;
  readonly settingsGraphNodeMinSize: string;
  readonly settingsGraphNodeMaxSize: string;
  readonly settingsGraphNodeDegreeScale: string;
  readonly settingsGraphNodeOpacity: string;
  readonly settingsGraphNodeTintFillOpacity: string;
  readonly settingsGraphNodeNeutralFillOpacity: string;
  readonly settingsGraphNodeStrokeWidth: string;
  readonly settingsGraphNodeActiveStrokeWidth: string;
  readonly settingsGraphEdgeWidth: string;
  readonly settingsGraphEdgeHighlightedWidth: string;
  readonly settingsGraphEdgeNeedsReviewWidth: string;
  readonly settingsGraphEdgeOpacity: string;
  readonly settingsGraphEdgeHighlightedOpacity: string;
  readonly settingsGraphEdgeDimmedOpacity: string;
  readonly settingsGraphEdgeInvalidatedOpacity: string;
  readonly settingsGraphEdgeDashDocLink: string;
  readonly settingsGraphEdgeDashCitation: string;
  readonly settingsGraphEdgeDashAssertion: string;
  readonly settingsGraphEdgeDashIdentityLink: string;
  readonly settingsGraphEdgeDashTag: string;
  readonly settingsGraphEdgeDashNeedsReview: string;
  readonly settingsGraphEdgeDashInvalidated: string;
  readonly settingsGraphDashSolid: string;
  readonly settingsGraphDashShortDash: string;
  readonly settingsGraphDashDashed: string;
  readonly settingsGraphDashDotted: string;
  readonly settingsGraphDashLongDash: string;
  readonly settingsGraphLabelNodeSize: string;
  readonly settingsGraphLabelClusterSize: string;
  readonly settingsGraphLabelEdgeSize: string;
  readonly settingsGraphLabelMaxChars: string;
  readonly settingsGraphLodLowZoom: string;
  readonly settingsGraphLodHighZoom: string;
  readonly settingsGraphClusterPadding: string;
  readonly settingsGraphClusterCornerRadius: string;
  readonly settingsGraphClusterFillOpacity: string;
  readonly settingsGraphClusterNeutralFillOpacity: string;
  readonly settingsGraphClusterStrokeOpacity: string;
  readonly settingsGraphClusterStrokeWidth: string;
  readonly settingsGraphPhysicsRepulsion: string;
  readonly settingsGraphPhysicsLinkDistance: string;
  readonly settingsGraphPhysicsLinkStrength: string;
  readonly settingsGraphPhysicsCenterStrength: string;
  readonly settingsGraphPhysicsCollisionRadius: string;
  readonly settingsGraphPhysicsCollisionStrength: string;
  readonly settingsGraphPhysicsVelocityDecay: string;
  readonly settingsGraphPhysicsTheta: string;
  readonly settingsGraphPhysicsAlphaDecay: string;
  readonly settingsGraphPhysicsAlphaMin: string;
  readonly settingsGraphPhysicsSeed: string;
  readonly settingsGraphPhysicsMaxNodes: string;
  readonly settingsGraphBackgroundPattern: string;
  readonly settingsGraphBackgroundPatternNone: string;
  readonly settingsGraphBackgroundPatternGrid: string;
  readonly settingsGraphBackgroundPatternDecorative: string;
  readonly settingsGraphBackgroundShowGrid: string;
  readonly settingsGraphBackgroundShowParticles: string;
  readonly settingsGraphBackgroundShowAstrolabe: string;
  readonly settingsGraphBackgroundOpacity: string;
  readonly settingsGraphBackgroundGridSize: string;
  readonly settingsGraphBackgroundMajorGridEvery: string;
  readonly settingsGraphBackgroundParticleCount: string;
  readonly settingsGraphBackgroundParticleSize: string;
  readonly settingsGraphBackgroundAnimateParticles: string;
  readonly settingsGraphBackgroundPointerRepulsion: string;
  readonly settingsGraphBackgroundMotionPolicy: string;
  readonly settingsGraphMotionSystem: string;
  readonly settingsGraphMotionReduce: string;
  readonly settingsGraphMotionFull: string;
  readonly settingsGraphCanvasGridSize: string;
  readonly settingsGraphCanvasShowGrid: string;
  readonly settingsGraphCanvasSnapToGrid: string;
  readonly settingsGraphCanvasDefaultNodeSize: string;
  readonly settingsGraphCanvasDefaultNodeColor: string;
  readonly settingsGraphCanvasBackground: string;
  readonly settingsGraphInkActiveBrush: string;
  readonly settingsGraphInkBrushPen: string;
  readonly settingsGraphInkBrushHighlighter: string;
  readonly settingsGraphInkBrushEraser: string;
  readonly settingsGraphInkColorPen: string;
  readonly settingsGraphInkColorHighlighter: string;
  readonly settingsGraphInkColorEraser: string;
  readonly settingsGraphInkSize: string;
  readonly settingsGraphInkOpacity: string;
  readonly settingsLocaleLabel: string;
  readonly settingsThemeLabel: string;
  readonly settingsPluginThemesLabel: string;
  readonly settingsPluginThemeSourceFormat: string;
  readonly settingsPluginThemeAppearanceLight: string;
  readonly settingsPluginThemeAppearanceDark: string;
  readonly settingsPluginThemeAppearanceBoth: string;
  readonly settingsPluginThemeFallbackWarning: string;
  readonly settingsThemeSystem: string;
  readonly settingsThemeLight: string;
  readonly settingsThemeDark: string;
  readonly settingsThemeObsidian: string;
  readonly settingsThemeMidnight: string;
  readonly settingsThemeSepia: string;
  readonly settingsThemeRose: string;
  readonly settingsThemeNord: string;
  readonly settingsThemeTokyoNight: string;
  readonly settingsThemeGruvbox: string;
  readonly settingsThemeCatppuccin: string;
  readonly settingsThemeSolarized: string;
  readonly settingsThemeEverforest: string;
  readonly settingsAccentSeedLabel: string;
  readonly settingsAccentIndigo: string;
  readonly settingsAccentBlue: string;
  readonly settingsAccentTeal: string;
  readonly settingsAccentEmerald: string;
  readonly settingsAccentRose: string;
  readonly settingsAccentAmber: string;
  readonly settingsAccentSlate: string;
  readonly settingsUiFontPresetLabel: string;
  readonly settingsUiFontCustomLabel: string;
  readonly settingsUiFontSizeLabel: string;
  readonly settingsEditorFontPresetLabel: string;
  readonly settingsEditorFontCustomLabel: string;
  readonly settingsEditorFontSizeLabel: string;
  readonly settingsEditorLineHeightLabel: string;
  readonly settingsEditorWidthLabel: string;
  readonly settingsEditorWidthNarrow: string;
  readonly settingsEditorWidthMedium: string;
  readonly settingsEditorWidthWide: string;
  readonly settingsMonoFontPresetLabel: string;
  readonly settingsMonoFontCustomLabel: string;
  readonly settingsMonoFontSizeLabel: string;
  readonly settingsDensityLabel: string;
  readonly settingsDensityComfortable: string;
  readonly settingsDensityCompact: string;
  readonly settingsCornerStyleLabel: string;
  readonly settingsCornerSharp: string;
  readonly settingsCornerM3: string;
  readonly settingsCornerPill: string;
  readonly settingsMotionSpeedLabel: string;
  readonly settingsMotionSnappy: string;
  readonly settingsMotionStandard: string;
  readonly settingsMotionSlow: string;
  readonly settingsMotionReduced: string;
  readonly settingsEditorSection: string;
  readonly settingsDefaultViewModeLabel: string;
  readonly settingsViewModeLivePreview: string;
  readonly settingsViewModeSource: string;
  readonly settingsViewModeReading: string;
  readonly settingsAutoSaveLabel: string;
  readonly settingsShowInlineTitleLabel: string;
  readonly settingsShowLineNumbersLabel: string;
  readonly settingsAutoPairBracketsLabel: string;
  readonly settingsSpellcheckLabel: string;
  readonly settingsVimModeLabel: string;
  readonly settingsAttachmentsHeading: string;
  readonly settingsAttachmentStorageModeLabel: string;
  readonly settingsAttachmentModeRelativeAssets: string;
  readonly settingsAttachmentModeSameFolder: string;
  readonly settingsAttachmentModeVaultAssets: string;
  readonly settingsCompressOversizedImagesLabel: string;
  readonly settingsCompressOversizedImagesHint: string;
  readonly settingsFindUnusedAttachmentsButton: string;
  readonly settingsFindUnusedAttachmentsScanning: string;
  readonly settingsUnusedAttachmentsEmpty: string;
  readonly settingsUnusedAttachmentsSummaryFormat: string;
  readonly settingsUnusedAttachmentsReadOnlyNotice: string;
  readonly commandCmdFindUnusedAttachments: string;
  readonly explorerUnusedAttachmentsButton: string;
  readonly settingsHotkeysSection: string;
  readonly settingsHotkeysDescription: string;
  readonly settingsHotkeysResetButton: string;
  readonly settingsHotkeysConflictAlert: string;
  readonly settingsHotkeysCommandLabel: string;
  readonly settingsHotkeysWhenLabel: string;
  readonly settingsHotkeysChordLabel: string;
  readonly settingsPrivacySection: string;
  readonly settingsAirGapLabel: string;
  readonly settingsAirGapDescription: string;
  readonly settingsAirGapActiveNotice: string;
  readonly settingsConfirmThresholdLabel: string;
  readonly settingsTurnCapLabel: string;
  readonly settingsAgentRuntimeLabel: string;
  readonly settingsRuntimeBuiltIn: string;
  readonly settingsRuntimeExternalAcp: string;
  readonly settingsPluginsSection: string;
  readonly settingsPluginRuntimeLabel: string;
  readonly settingsPluginLicenseLabel: string;
  readonly settingsPluginDigestLabel: string;
  readonly settingsPluginCapabilitiesLabel: string;
  readonly settingsPluginTogglePrefix: string;
  readonly settingsPluginFaultHealthy: string;
  readonly settingsPluginFaultDegraded: string;
  readonly settingsPluginFaultDisabled: string;
  readonly settingsPluginStatusActive: string;
  readonly settingsPluginStatusDisabled: string;
  readonly settingsPluginStatusConsentRequired: string;
  readonly settingsPluginStatusEscalationPaused: string;
  readonly settingsPluginStatusError: string;
  readonly settingsPluginRetryButton: string;
  readonly settingsPluginReviewConsentButton: string;
  readonly settingsPluginEmptyState: string;
  readonly settingsPluginVaultOverrideLabel: string;
  readonly settingsPluginErrorPrefix: string;
  readonly settingsPluginActivatedNotice: string;
  readonly settingsPluginDisabledNotice: string;
  readonly settingsPluginContributesLabel: string;
  readonly unsupportedFormatTitle: string;
  readonly unsupportedFormatDescription: string;
  readonly unsupportedFormatOpenExternallyHint: string;
  readonly unsupportedFormatPluginHintPrefix: string;
  readonly unsupportedFormatOpenPluginManager: string;
  readonly unsupportedFormatSourceConfined: string;
  readonly pluginViewerLoading: string;
  readonly pluginViewerErrorTitle: string;
  readonly pluginViewerRetryButton: string;
  readonly pluginViewerPanelBadge: string;
  readonly pluginViewerEmptyTree: string;
  readonly canvasLinkedViewRefreshDirty: string;
  readonly canvasLinkedViewSourceUnavailable: string;
  readonly canvasLinkedViewRefreshFailed: string;
  readonly canvasProjectionLoading: string;
  readonly canvasProjectionErrorTitle: string;
  readonly canvasProjectionRetryButton: string;
  readonly agentProviderPluginBadge: string;
  readonly pluginConsentDialogTitle: string;
  readonly pluginConsentEscalationTitle: string;
  readonly pluginConsentInitialBanner: string;
  readonly pluginConsentEscalationBanner: string;
  readonly pluginConsentAddedHeading: string;
  readonly pluginConsentNewBadge: string;
  readonly pluginConsentPreviousHeading: string;
  readonly pluginConsentRequestedHeading: string;
  readonly pluginConsentOfflineNote: string;
  readonly pluginConsentApproveButton: string;
  readonly pluginConsentCancelButton: string;
  readonly settingsImportKvpkgHeading: string;
  readonly settingsImportKvpkgPathLabel: string;
  readonly settingsImportKvpkgPathPlaceholder: string;
  readonly settingsImportKvpkgButton: string;
  readonly settingsImportKvpkgPickerLabel: string;
  readonly settingsImportKvpkgBrowseNative: string;
  readonly settingsImportKvpkgSuccess: string;
  readonly settingsHardwareSection: string;
  readonly settingsHardwareToggleLabel: string;
  readonly settingsHardwareToggleDescription: string;
  readonly settingsHardwareRestartHint: string;
  readonly settingsGpuCompositingLabel: string;
  readonly settingsGpuWebglLabel: string;
  readonly settingsGpuVideoDecodeLabel: string;
  readonly settingsGpuVulkanLabel: string;
  readonly settingsGpuEnabledLabel: string;
  readonly settingsGpuDisabledLabel: string;
  readonly settingsDoctorButton: string;
  readonly settingsDoctorHint: string;
  readonly settingsMcpSection: string;
  readonly settingsMcpHint: string;
  readonly settingsMcpRefreshButton: string;
  readonly settingsMcpRefreshing: string;
  readonly settingsMcpUnavailable: string;
  readonly settingsMcpGlobalEnabled: string;
  readonly settingsMcpGlobalDisabled: string;
  readonly settingsMcpAirGapOn: string;
  readonly settingsMcpAirGapOff: string;
  readonly settingsMcpLocalHeading: string;
  readonly settingsMcpLocalStatusRunning: string;
  readonly settingsMcpLocalStatusDisabled: string;
  readonly settingsMcpLocalStatusError: string;
  readonly settingsMcpLocalStatusUnavailable: string;
  readonly settingsMcpLocalDisabledHint: string;
  readonly settingsMcpTransportLabel: string;
  readonly settingsMcpTransportNone: string;
  readonly settingsMcpTransportStdio: string;
  readonly settingsMcpVaultLabel: string;
  readonly settingsMcpClientIdLabel: string;
  readonly settingsMcpReadOnlyBadge: string;
  readonly settingsMcpReadWriteBadge: string;
  readonly settingsMcpCapabilitiesLabel: string;
  readonly settingsMcpToolsLabel: string;
  readonly settingsMcpNoneListed: string;
  readonly settingsMcpConnectionsHeading: string;
  readonly settingsMcpConnectionsEmpty: string;
  readonly settingsMcpConnectionsTruncated: string;
  readonly settingsMcpConnectionStatusConnected: string;
  readonly settingsMcpConnectionStatusDisconnected: string;
  readonly settingsMcpConnectionStatusError: string;
  readonly settingsMcpConnectionTargetLabel: string;
  readonly settingsMcpConnectionCapabilityLabel: string;
  readonly settingsMcpConnectionAttachedLabel: string;
  readonly settingsMcpRecentErrorsHeading: string;
  readonly settingsMcpRecentErrorsEmpty: string;
  readonly settingsMcpErrorsTruncated: string;
  readonly settingsMcpErrorSourceLocal: string;
  readonly settingsMcpErrorSourceClient: string;
  readonly settingsMcpGeneratedAtLabel: string;
  readonly headerToggleSidebar: string;
  readonly headerToggleInspector: string;
  readonly headerSaveButton: string;
  readonly headerSavedBadge: string;
  readonly headerUnsavedBadge: string;
  readonly headerGpuPillEnabled: string;
  readonly headerGpuPillDisabled: string;
  readonly headerNewNoteButton: string;
  readonly headerOpenFolderButton: string;
  readonly emptyOpenLocalFolderButton: string;
  readonly emptyCreateVaultButton: string;
  readonly emptyCreateVaultPlaceholder: string;
  readonly emptyCreateVaultSubmit: string;
  readonly onboardingBrowseFolderButton: string;
  readonly onboardingSelectedFolderLabel: string;
  readonly inspectorPanelTitle: string;
  readonly inspectorOutlineHeading: string;
  readonly inspectorOutlineEmpty: string;
  readonly inspectorMediaOutlineEmpty: string;
  readonly inspectorStatsHeading: string;
  readonly inspectorStatsWords: string;
  readonly inspectorStatsChars: string;
  readonly inspectorStatsBytes: string;
  readonly inspectorStatsLines: string;
  readonly inspectorGroundHeading: string;
  readonly inspectorGroundEmpty: string;
  readonly inspectorVaultHeading: string;
  readonly inspectorVaultSourcesCount: string;
  readonly inspectorNoVault: string;
  readonly documentInspectorTablistLabel: string;
  readonly documentInspectorTabOutline: string;
  readonly documentInspectorTabBacklinks: string;
  readonly documentInspectorTabProperties: string;
  readonly documentInspectorBacklinksHeading: string;
  readonly documentInspectorBacklinksEmpty: string;
  readonly documentInspectorBacklinkOpen: string;
  readonly documentInspectorPropertiesHeading: string;
  readonly documentInspectorPropPath: string;
  readonly documentInspectorPropType: string;
  readonly documentInspectorPropDocId: string;
  readonly documentInspectorPropSource: string;
  readonly documentInspectorPropStatus: string;
  readonly documentInspectorPropHeadings: string;
  readonly documentInspectorPropLinks: string;
  readonly documentInspectorPropUnavailable: string;
  readonly documentInspectorTypeNote: string;
  readonly documentInspectorTypeMedia: string;
  readonly contextInspectorTitle: string;
  readonly contextInspectorRedactToggle: string;
  readonly contextInspectorRedactedOn: string;
  readonly contextInspectorRedactedOff: string;
  readonly contextInspectorRefresh: string;
  readonly contextInspectorLoading: string;
  readonly contextInspectorEmpty: string;
  readonly contextInspectorLayer1Title: string;
  readonly contextInspectorLayer1Subtitle: string;
  readonly contextInspectorLayer2Title: string;
  readonly contextInspectorLayer2Subtitle: string;
  readonly contextInspectorCitedSpansHeading: string;
  readonly contextInspectorCitedSpansEmpty: string;
  readonly contextInspectorEstimatedCost: string;
  readonly contextInspectorActualCost: string;
  readonly contextInspectorCacheSavings: string;
  readonly contextInspectorCachedTokensFormat: string;
  readonly contextInspectorAcpReportedUsage: string;
  readonly contextInspectorAcpManaged: string;
  readonly contextInspectorLocalFree: string;
  readonly contextInspectorNoCostData: string;
  readonly contextInspectorNotReported: string;
  readonly contextInspectorRuntimeBuiltin: string;
  readonly contextInspectorRuntimeAcp: string;
  readonly contextInspectorOpenStandalone: string;
  readonly contextInspectorClose: string;
  readonly contextInspectorTurnSelectorLabel: string;
  readonly contextInspectorTurnButtonFormat: string;
  readonly contextInspectorZoneMetersHeading: string;
  readonly contextInspectorZone1a: string;
  readonly contextInspectorZone1b: string;
  readonly contextInspectorZone2: string;
  readonly contextInspectorZone3: string;
  readonly contextInspectorZoneBytesFormat: string;
  readonly contextInspectorZoneUnbudgeted: string;
  readonly contextInspectorZone1Sha: string;
  readonly contextInspectorRevisionHeading: string;
  readonly contextInspectorPinnedRevision: string;
  readonly contextInspectorActiveRevision: string;
  readonly contextInspectorPendingRevision: string;
  readonly contextInspectorRevisionNone: string;
  readonly contextInspectorRevisionParent: string;
  readonly contextInspectorRevisionDiffFormat: string;
  readonly contextInspectorRevisionRollback: string;
  readonly contextInspectorRevisionActiveBadge: string;
  readonly contextInspectorRevisionPinnedBadge: string;
  readonly contextInspectorRevisionPendingBadge: string;
  readonly contextInspectorRevisionRulesHidden: string;
  readonly contextInspectorRollbackNoticeFormat: string;
  readonly contextInspectorCompactionTimelineHeading: string;
  readonly contextInspectorCompactionEmpty: string;
  readonly contextInspectorCompactionActionNone: string;
  readonly contextInspectorCompactionActionCompact: string;
  readonly contextInspectorCompactionActionSpill: string;
  readonly contextInspectorCompactionActionTruncate: string;
  readonly contextInspectorCompactionSummaryFormat: string;
  readonly contextInspectorCacheComparisonHeading: string;
  readonly contextInspectorEstimatedInputTokens: string;
  readonly contextInspectorProviderCachedTokens: string;
  readonly contextInspectorProviderInputTokens: string;
  readonly contextInspectorProviderOutputTokens: string;
  readonly contextInspectorCacheRatioFormat: string;
  readonly contextInspectorRawTextHeading: string;
  readonly contextInspectorRawTextRedacted: string;
  readonly contextInspectorRawTextMissing: string;
  readonly contextInspectorRawTextCollapsedHint: string;
  readonly contextInspectorToolCallsHeading: string;
  readonly contextInspectorContextRefsHeading: string;
  readonly contextInspectorAcpLayer2Notice: string;
  readonly contextInspectorAcpActivityHeading: string;
  readonly contextInspectorAcpAdapterLabel: string;
  readonly contextInspectorAcpTouchedDocsFormat: string;
  readonly contextInspectorAcpToolActivityFormat: string;
  readonly contextInspectorAcpNoByteTelemetry: string;
  readonly contextInspectorSnapshotMetadataHeading: string;
  readonly contextInspectorByteCountsFormat: string;
  readonly commandPaletteTitle: string;
  readonly commandPaletteQuickOpenTitle: string;
  readonly commandPaletteSearchLabel: string;
  readonly commandPaletteSearchPlaceholder: string;
  readonly commandPaletteQuickOpenPlaceholder: string;
  readonly commandPaletteEmpty: string;
  readonly commandPaletteCategoryAction: string;
  readonly commandPaletteCategoryNote: string;
  readonly commandPaletteCategoryTab: string;
  readonly commandPaletteNewTabButton: string;
  readonly commandPaletteQuickOpenHint: string;
  readonly commandCmdVaultGrep: string;
  readonly headerVaultGrepHint: string;
  readonly vaultGrepTitle: string;
  readonly vaultGrepSearchLabel: string;
  readonly vaultGrepSearchPlaceholder: string;
  readonly vaultGrepSearchButton: string;
  readonly vaultGrepSearching: string;
  readonly vaultGrepModeLiteral: string;
  readonly vaultGrepModeRegex: string;
  readonly vaultGrepCaseSensitive: string;
  readonly vaultGrepEmptyPrompt: string;
  readonly vaultGrepNoMatches: string;
  readonly vaultGrepSummaryFormat: string;
  readonly vaultGrepTruncatedNote: string;
  readonly vaultGrepSkippedFormat: string;
  readonly vaultGrepOpenNewTab: string;
  readonly vaultGrepLocationLabel: string;
  readonly vaultGrepMaxMatchesLabel: string;
  readonly vaultGrepContextLinesLabel: string;
  readonly vaultGrepGroupByFile: string;
  readonly vaultGrepLoadMore: string;
  readonly vaultGrepLoadingMore: string;
  readonly vaultGrepFileMatchCount: string;
  readonly vaultGrepWholeWord: string;
  readonly vaultGrepSourceScopeLabel: string;
  readonly vaultGrepAllSources: string;
  readonly vaultGrepIncludeGlobsLabel: string;
  readonly vaultGrepIncludeGlobsPlaceholder: string;
  readonly vaultGrepExcludeGlobsLabel: string;
  readonly vaultGrepExcludeGlobsPlaceholder: string;
  readonly vaultGrepRecentSearches: string;
  readonly vaultGrepClearHistory: string;
  readonly vaultGrepPinResults: string;
  readonly vaultGrepPinnedTitle: string;
  readonly vaultGrepUnpinResults: string;
  readonly searchTierQuickOpen: string;
  readonly searchTierExactText: string;
  readonly searchTierAskVault: string;
  readonly searchTierGroupLabel: string;
  readonly searchAskInsteadButton: string;
  readonly qcceQueryLabel: string;
  readonly qcceQueryPlaceholder: string;
  readonly qcceQuerySubmitButton: string;
  readonly qcceQuerySearching: string;
  readonly qcceQueryResetButton: string;
  readonly qcceLocalCostBadge: string;
  readonly qcceLocalCostTooltip: string;
  readonly qcceL0FallbackBanner: string;
  readonly qcceL1PartialBanner: string;
  readonly qcceCoverageL0Tag: string;
  readonly qcceCoverageL1Tag: string;
  readonly qcceFilterToggleButton: string;
  readonly qcceFilterPopoverLabel: string;
  readonly qcceFilterAsOfLabel: string;
  readonly qcceFilterAsOfPlaceholder: string;
  readonly qcceFilterAsOfHint: string;
  readonly qcceFilterMaxResultsLabel: string;
  readonly qcceFilterApplyButton: string;
  readonly qcceFilterResetButton: string;
  readonly qcceSynthesizeButton: string;
  readonly qcceSynthesizeLocalEstimate: string;
  readonly qcceSynthesizeCloudEstimate: string;
  readonly qcceSynthesizeAirGappedNote: string;
  readonly qcceSynthesizeHandoffNotice: string;
  readonly qcceEmptyQueryResult: string;
  readonly qcceEmptyQueryHint: string;
  readonly qcceMetaSummaryFormat: string;
  readonly l1ExtractDialogTitle: string;
  readonly l1ExtractDialogDescription: string;
  readonly l1ExtractScopeLabel: string;
  readonly l1ExtractEligibleCountLabel: string;
  readonly l1ExtractExcludedCountLabel: string;
  readonly l1ExtractExcludedHeading: string;
  readonly l1ExtractExcludedEmpty: string;
  readonly l1ExtractExcludedReasonCode: string;
  readonly l1ExtractExcludedReasonSpreadsheet: string;
  readonly l1ExtractExcludedReasonOther: string;
  readonly l1ExtractEstimateLabel: string;
  readonly l1ExtractProviderLabel: string;
  readonly l1ExtractCostLocalNote: string;
  readonly l1ExtractCostPaidNote: string;
  readonly l1ExtractAutoToggleLabel: string;
  readonly l1ExtractAutoToggleDescription: string;
  readonly l1ExtractAutoDisabledPaidNote: string;
  readonly l1ExtractCancelButton: string;
  readonly l1ExtractConfirmButton: string;
  readonly l1ExtractConfirmCountFormat: string;
  readonly l1ExtractRunningLabel: string;
  readonly l1ExtractEmptyPlanNote: string;
  readonly l1ExtractNoProviderNote: string;
  readonly l1ExtractAirGapBlocked: string;
  readonly l1ExtractScopeVaultLabel: string;
  readonly l1ExtractScopeQueryHitsLabel: string;
  readonly l1ExtractPromptTitleFormat: string;
  readonly l1ExtractPromptBody: string;
  readonly l1ExtractPromptAnswerNowButton: string;
  readonly l1ExtractPromptExtractButton: string;
  readonly l1ExtractPromptEstimatingLabel: string;
  readonly l1ExtractPromptDismissLabel: string;
  readonly l1ExtractResultNoticeFormat: string;
  readonly l1ExtractErrorNoticeFormat: string;
  readonly l1ExtractLocalFreeBadge: string;
  readonly l1ExtractPaidBadgeFormat: string;
  readonly l1ExtractRetryButton: string;
  readonly l1ExtractContextAction: string;
  readonly commandCmdQcceSearch: string;
  readonly agentsSynthesisQueueTitle: string;
  readonly agentsSynthesisQueueSubtitle: string;
  readonly agentsSynthesisQueueManualNote: string;
  readonly agentsSynthesisQueueDismiss: string;
  readonly emptyOpenFolderPlaceholder: string;
  readonly emptyOpenFolderSubmit: string;
  readonly emptyOpenManifestPlaceholder: string;
  readonly emptyOpenManifestSubmit: string;
  readonly settingsOptionCustom: string;
  readonly settingsStateOn: string;
  readonly settingsStateOff: string;
  readonly settingsGpuStateEnabled: string;
  readonly settingsGpuStateDisabled: string;
  readonly settingsGpuStateUnavailable: string;
  readonly editorReadingModeBadge: string;
  readonly commandCmdSwitchNotes: string;
  readonly commandCmdSwitchReader: string;
  readonly readerCompanionNoteExported: string;
  readonly readerCompanionNoteExportFailed: string;
  readonly readerAnnotationSaveFailed: string;
  readonly readerAnchorLinkCopied: string;
  readonly readerAnchorJumpFailed: string;
  readonly readerVisualDocumentLoadFailed: string;
  readonly readerPdfDocumentLoadFailed: string;
  readonly readerEbookUnsupported: string;
  readonly readerEbookEncrypted: string;
  readonly readerEbookCorrupt: string;
  readonly readerEbookOversized: string;
  readonly readerEbookLimitExceeded: string;
  readonly readerEbookEmpty: string;
  readonly readerEbookParseFailed: string;
  readonly commandCmdSwitchEvidence: string;
  readonly commandCmdSwitchAgents: string;
  readonly commandCmdNewNote: string;
  readonly commandCmdSaveNote: string;
  readonly commandCmdOpenFolderVault: string;
  readonly commandCmdToggleTheme: string;
  readonly commandCmdToggleSidebar: string;
  readonly commandCmdToggleInspector: string;
  readonly commandCmdOpenContextInspector: string;
  readonly commandCmdToggleVim: string;
  readonly commandCmdToggleLivePreview: string;
  readonly commandCmdToggleTerminal: string;
  readonly commandCmdToggleReaderFullscreen: string;
  readonly commandCmdOpenSettings: string;
  readonly agentsTabTitle: string;
  readonly agentsTabBody: string;
  readonly agentsRuntimeLabel: string;
  readonly agentsAirGapStatusOn: string;
  readonly agentsAirGapStatusOff: string;
  readonly vimCommandInputLabel: string;
  readonly wmSplitRight: string;
  readonly wmSplitDown: string;
  readonly wmPopOutFloating: string;
  readonly wmSendToScratchpad: string;
  readonly wmZoomPane: string;
  readonly wmRestorePane: string;
  readonly wmUndoLayout: string;
  readonly wmRedoLayout: string;
  readonly wmCloseSplit: string;
  readonly wmCloseTab: string;
  readonly wmDockBack: string;
  readonly wmScratchpadButton: string;
  readonly wmScratchpadTitle: string;
  readonly wmScratchpadEmpty: string;
  readonly wmScratchpadRecall: string;
  readonly wmDockZoneCenter: string;
  readonly wmDockZoneLeft: string;
  readonly wmDockZoneRight: string;
  readonly wmDockZoneTop: string;
  readonly wmDockZoneBottom: string;
  readonly wmResizeLeftSidebar: string;
  readonly wmResizeRightInspector: string;
  readonly wmResizeSplitDivider: string;
  readonly wmFloatingClose: string;
  readonly wmFloatingWindowBadge: string;
  readonly wmPaneTabsLabel: string;
  readonly wmPaneActionsLabel: string;
  readonly settingsWorkspaceWmHeading: string;
  readonly settingsWmModKeyLabel: string;
  readonly settingsWmModKeyAlt: string;
  readonly settingsWmModKeyMeta: string;
  readonly settingsWmDragToDockLabel: string;
  readonly settingsWmGestureHint: string;
  readonly errorCodeSourceNotFound: string;
  readonly errorCodeSourceReadOnly: string;
  readonly errorCodeVaultNotFound: string;
  readonly errorCodePluginBundleInvalid: string;
  readonly errorCodeCapabilityDenied: string;
  readonly errorCodeRateLimited: string;
  readonly errorCodeOffline: string;
  readonly errorCodeSaveConflict: string;
  readonly errorFallbackGeneric: string;
  readonly profileAvatarButtonLabel: string;
  readonly profileAvatarSectionLabel: string;
  readonly profileAvatarInitialsLabel: string;
  readonly profileAvatarAccentLabel: string;
  readonly emojiPickerSearchLabel: string;
  readonly emojiPickerSearchPlaceholder: string;
  readonly emojiPickerQuickPicksLabel: string;
  readonly emojiPickerEmpty: string;
  readonly emojiPickerUploadImage: string;
  readonly emojiPickerCompressingLabel: string;
  readonly emojiPickerInvalidImageError: string;
  readonly emojiPickerReset: string;
  readonly emojiPickerCategoryTabsLabel: string;
  readonly emojiPickerCategoryAll: string;
  readonly emojiPickerCategorySmileys: string;
  readonly emojiPickerCategoryPeople: string;
  readonly emojiPickerCategoryAnimals: string;
  readonly emojiPickerCategoryFood: string;
  readonly emojiPickerCategoryTravel: string;
  readonly emojiPickerCategoryActivities: string;
  readonly emojiPickerCategoryObjects: string;
  readonly emojiPickerCategorySymbols: string;
  readonly emojiPickerCategoryFlags: string;
  readonly emojiPickerGridLabel: string;
  readonly emojiPickerCountFormat: string;
  readonly colorPaletteNativeLabel: string;
  readonly colorPaletteHexLabel: string;
  readonly colorPaletteHexInvalid: string;
  readonly explorerModeTabsLabel: string;
  readonly explorerModeTree: string;
  readonly explorerModeClusters: string;
  readonly explorerModeGraph: string;
  readonly explorerCustomizeItem: string;
  readonly explorerCustomizeTitle: string;
  readonly explorerAccentTagLabel: string;
  readonly explorerAccentDefault: string;
  readonly explorerAssignGroups: string;
  readonly explorerAssignGroupsTitle: string;
  readonly explorerNoGroupsYet: string;
  readonly clustersNewGroupButton: string;
  readonly clustersGroupNameLabel: string;
  readonly clustersGroupNamePlaceholder: string;
  readonly clustersGroupEmojiLabel: string;
  readonly clustersGroupColorLabel: string;
  readonly clustersGroupCreateSubmit: string;
  readonly clustersDeleteGroup: string;
  readonly clustersUnassignItem: string;
  readonly clustersUngroupedHeading: string;
  readonly clustersAssignToGroupLabel: string;
  readonly clustersEmptyGroup: string;
  readonly graphRegionLabel: string;
  readonly graphMode2d: string;
  readonly graphStatsFormat: string;
  readonly graphEmpty: string;
  readonly graphFilterPlaceholder: string;
  readonly graphZoomIn: string;
  readonly graphZoomOut: string;
  readonly graphFitView: string;
  readonly graphReheatLayout: string;
  readonly graphShowOrphans: string;
  readonly graphShowTags: string;
  readonly graphInteractionLegend: string;
  readonly graphClearFocus: string;
  readonly graphFocusedNeighborsNotice: string;
  readonly graphMenuLabel: string;
  readonly graphMenuOpenTab: string;
  readonly graphMenuSplitRight: string;
  readonly graphMenuSplitDown: string;
  readonly graphMenuPopOut: string;
  readonly graphMenuCustomize: string;
  readonly graphMenuAddToGroup: string;
  readonly graphMenuFocusNeighbors: string;
  readonly graphMenuPinPosition: string;
  readonly graphMenuUnpinPosition: string;
  readonly graphLayerGroupLabel: string;
  readonly graphLayerL0: string;
  readonly graphLayerL1: string;
  readonly graphLayerBoth: string;
  readonly graphScopeGlobal: string;
  readonly graphScopeLocal: string;
  readonly graphDepthFormat: string;
  readonly graphShowInvalidated: string;
  readonly graphCoverageL0Only: string;
  readonly graphCoverageL1Partial: string;
  readonly graphCoverageL1Complete: string;
  readonly graphAsOfButton: string;
  readonly graphAsOfHead: string;
  readonly graphAsOfCommitLabel: string;
  readonly graphAsOfTimestampLabel: string;
  readonly graphAsOfHorizonLabel: string;
  readonly graphAsOfReset: string;
  readonly graphLegendHeading: string;
  readonly graphLegendValid: string;
  readonly graphLegendNeedsReview: string;
  readonly graphLegendInvalidated: string;
  readonly graphProvenanceTitle: string;
  readonly graphProvenanceJump: string;
  readonly graphProvenanceClose: string;
  readonly graphProvenanceStatusValid: string;
  readonly graphProvenanceStatusNeedsReview: string;
  readonly graphProvenanceStatusInvalidated: string;
  readonly graphProvenanceCommit: string;
  readonly graphProvenanceSpan: string;
  readonly graphProvenanceNoQuote: string;
  readonly graphMenuJumpProvenance: string;
  readonly editorReadingModeSwitchToReading: string;
  readonly editorReadingModeEmpty: string;
  readonly editorMathRenderError: string;
  readonly editorSlashHint: string;
  readonly editorSlashMenuLabel: string;
  readonly windowMinimize: string;
  readonly windowMaximize: string;
  readonly windowRestore: string;
  readonly windowClose: string;
  readonly topbarNewTab: string;
  readonly ribbonLabel: string;
  readonly ribbonFiles: string;
  readonly ribbonSearch: string;
  readonly ribbonGraph: string;
  readonly ribbonPalette: string;
  readonly ribbonScratchpad: string;
  readonly ribbonTerminal: string;
  readonly ribbonSettings: string;
  readonly explorerVaultSwitcherLabel: string;
  readonly vaultRestoreMissingNotice: string;
  readonly vaultRestoreInvalidNotice: string;
  readonly vaultRestoreUnreadableNotice: string;
  readonly vaultRestoreMismatchNotice: string;
  readonly vaultRestoreDismissButton: string;
  readonly workbenchRecentVaultsTitle: string;
  readonly workbenchOpenRecentVaultLabel: string;
  readonly explorerDropOverlayTitle: string;
  readonly dropOverlayTitle: string;
  readonly dropOverlayHint: string;
  readonly dropImportSuccessFiles: string;
  readonly dropImportSuccessFolders: string;
  readonly dropImportSuccessMixed: string;
  readonly dropImportErrorNoVault: string;
  readonly dropImportErrorReadOnly: string;
  readonly dropImportErrorTooLarge: string;
  readonly dropImportErrorInvalid: string;
  readonly dropImportErrorUnsupported: string;
  readonly dropImportErrorNotFound: string;
  readonly dropImportErrorFallback: string;
  readonly dropImportStatusRegionLabel: string;
  readonly explorerLinkPathButton: string;
  readonly statusBarLabel: string;
  readonly statusVaultReady: string;
  readonly statusVaultWarningsFormat: string;
  readonly statusBacklinksFormat: string;
  readonly statusWordsFormat: string;
  readonly statusCharsFormat: string;
  readonly statusGpuOn: string;
  readonly statusGpuOff: string;
  readonly statusLocalMode: string;
  readonly agentChatTitle: string;
  readonly agentProviderLabel: string;
  readonly agentAirGapProviderBlocked: string;
  readonly agentSessionLabel: string;
  readonly agentNewSessionButton: string;
  readonly agentForkSessionButton: string;
  readonly agentHistoryRefreshButton: string;
  readonly agentCancelRunButton: string;
  readonly agentSendButton: string;
  readonly agentComposerLabel: string;
  readonly agentComposerPlaceholder: string;
  readonly agentComposerCostFormat: string;
  readonly agentComposerAcpCostFormat: string;
  readonly agentSlashMenuLabel: string;
  readonly agentSlashUnsupportedBadge: string;
  readonly agentsRuntimeBuiltInGroup: string;
  readonly agentsRuntimeAcpGroup: string;
  readonly agentEmptyTitle: string;
  readonly agentEmptyHint: string;
  readonly agentUserBadge: string;
  readonly agentAssistantBadge: string;
  readonly agentSystemBadge: string;
  readonly agentStreamingBadge: string;
  readonly agentThinkingLabel: string;
  readonly agentToolStatusRunning: string;
  readonly agentToolStatusOk: string;
  readonly agentToolStatusError: string;
  readonly agentToolStatusDenied: string;
  readonly agentApprovalTitle: string;
  readonly agentApprovalTrustVaultMcp: string;
  readonly agentApprovalTrustExternalHost: string;
  readonly agentApprovalApproveOnce: string;
  readonly agentApprovalAllowSession: string;
  readonly agentApprovalDeny: string;
  readonly agentApprovalResolvedPrefix: string;
  readonly agentCanvasContextLabel: string;
  readonly agentCanvasContextClear: string;
  readonly agentCanvasContextSummaryFormat: string;
  readonly agentCanvasContextNoSelection: string;
  readonly agentCitationsHeading: string;
  readonly agentCitationJumpButton: string;
  readonly agentUsageActualFormat: string;
  readonly agentUsageActualCachedFormat: string;
  readonly agentContextBadgeLabel: string;
  readonly agentContextBadgeTokensFormat: string;
  readonly agentContextPopoverLabel: string;
  readonly agentForkedBadge: string;
  readonly agentGoalLabel: string;
  readonly agentSkillsLabel: string;
  readonly agentSynthesizeWithPromptButton: string;
  readonly externalReloadNotice: string;
  readonly externalRelocatedNotice: string;
  readonly externalConflictBannerTitle: string;
  readonly externalConflictBannerBody: string;
  readonly externalConflictActionDiff: string;
  readonly externalConflictActionReload: string;
  readonly externalConflictActionOverwrite: string;
  readonly externalConflictActionSaveCopy: string;
  readonly externalConflictDiffRegionLabel: string;
  readonly externalConflictDiffLocalLabel: string;
  readonly externalConflictDiffDiskLabel: string;
  readonly externalConflictDiffUnavailable: string;
  readonly externalConflictDiffIdentical: string;
  readonly externalConflictDiffTruncatedNotice: string;
  readonly externalConflictReloadedNotice: string;
  readonly externalConflictSavedCopyNotice: string;
  readonly externalDeletedBannerTitle: string;
  readonly externalDeletedBannerBody: string;
  readonly externalDeletedSaveBackButton: string;
  readonly externalDeletedCloseButton: string;
  readonly externalDeletedRestoredNotice: string;
}

/** Explicit `en` / `zh-CN` dictionary with 100% key parity for workbench UX. */
export const WORKBENCH_I18N_DICTIONARY: Readonly<
  Record<LocaleId, WorkbenchTranslationCatalog>
> = {
  en: {
    explorerSectionLabel: "Vault source files and folders",
    explorerSearchLabel: "Filter Vault sources",
    explorerSearchPlaceholder: "Search notes, media, or folders...",
    explorerDropzoneLabel: "Drop folders or files into this Vault",
    explorerDropzoneHint:
      "Drag notes or CBZ/PDF media here, or use Add Folder / File.",
    explorerAddButton: "Add Folder / File",
    explorerManualPathLabel: "Folder or file path to link",
    explorerManualPathPlaceholder: "notes/research-summary.md or chapter-2.cbz",
    explorerManualSubmit: "Link to Vault",
    explorerManualCancel: "Cancel",
    explorerFilePickerLabel: "Choose local files to add to Vault",
    explorerNoMatches: "No Vault items match your filter.",
    explorerExpandFolder: "Expand folder",
    explorerCollapseFolder: "Collapse folder",
    explorerNewNoteButton: "+ New Note",
    explorerNewFileButton: "New File...",
    explorerNewFolderButton: "+ New Folder",
    explorerQuickUntitledButton: "Quick Untitled",
    explorerOpenVaultButton: "Open Vault",
    explorerNewNoteLabel: "New note file name",
    explorerNewNotePlaceholder: "Untitled.md (or leave blank)",
    explorerNewFileLabel: "New file name (any extension)",
    explorerNewFilePlaceholder: "notes.txt, config.json, diagram.mermaid",
    explorerNewFolderLabel: "New folder name",
    explorerNewFolderPlaceholder: "Untitled (or folder name)",
    explorerCreateSubmit: "Create",
    explorerRenameAction: "Rename",
    explorerRenameInputLabel: "Rename item",
    explorerRenameEmptyError: "Name cannot be empty.",
    explorerRenameInvalidCharsError:
      "Name cannot contain slashes, '..', or reserved symbols.",
    explorerRenameCollisionError:
      "An item with that name already exists in this folder.",
    explorerAttachAccessLegend: "External folder access policy",
    explorerAttachAccessReadWrite: "Read & Write",
    explorerAttachAccessReadWriteHint:
      "Kveria can create and edit notes directly inside this folder.",
    explorerAttachAccessReadOnly: "Read-Only",
    explorerAttachAccessReadOnlyHint:
      "Never modifies or writes notes into this folder; new notes fall back to Vault Home (./notes).",
    explorerAttachBrowseFolderButton: "Browse Folder...",
    explorerReadOnlyBadge: "Read-Only",
    explorerPlacementLabel: "New file placement",
    explorerPlacementActiveFolder: "Same folder as active file",
    explorerPlacementAlwaysDefault: "Always Vault default folder",
    explorerGroupAutoAttachHint: "Auto-adds to group: {group}",
    explorerClusterNewNoteButton: "+ Note",
    explorerCreationWarningGlobHidden:
      'Created "{path}" in source "{source}", but it is hidden from the indexed tree by includeGlobs / excludeGlobs.',
    explorerCreationWarningReadOnlyFallback:
      'Active folder is read-only; created "{path}" in Vault default folder "{source}".',
    explorerCreationWarningLocationLabel: "Saved on disk at",
    explorerMoreActionsLabel: "More actions",
    explorerContextMenuLabel: "Explorer item actions",
    explorerDetachSourceAction: "Detach Folder from Vault",
    explorerDetachSourceLastTooltip:
      "A Vault must keep at least one attached folder.",
    explorerTrashItemAction: "Move to Trash",
    explorerTrashReadOnlyTooltip:
      "This folder is attached as Read-Only; files cannot be trashed or modified.",
    explorerRemoveFromGroupAction: "Remove from File Group",
    explorerNotificationsRegionLabel: "Explorer notifications",
    explorerLinkToastRenamedTitle: 'Renamed "{name}"',
    explorerLinkToastMovedTitle: 'Moved "{name}"',
    explorerLinkToastCopiedTitle: 'Copied "{name}"',
    explorerLinkToastSummary:
      "Updated {links} incoming link(s) across {files} file(s).",
    explorerLinkToastZeroSummary: "No incoming links needed updating.",
    explorerLinkToastReadOnlySkipped:
      "{count} link(s) inside Read-Only folders were left untouched.",
    explorerLinkToastCloseButton: "Dismiss notification",
    explorerTrashDialogTitle: 'Move "{name}" to Trash?',
    explorerTrashNonEmptyBody:
      "This folder contains {count} item(s). Moving it to the OS Trash will remove it from this Vault until restored.",
    explorerTrashUnavailableTitle: 'OS Trash Unavailable for "{name}"',
    explorerTrashUnavailableBody:
      "The operating system Trash is unavailable in this environment. Permanently delete this item from disk? This cannot be undone.",
    explorerTrashConfirmButton: "Move to Trash",
    explorerTrashPermanentButton: "Delete Permanently",
    explorerDetachDialogTitle: 'Detach "{name}" from Vault?',
    explorerDetachDialogBody:
      "Detaching only removes this folder reference from the Vault manifest. All files on disk remain completely untouched.",
    explorerDetachConfirmButton: "Detach Folder",
    explorerCrossMoveDialogTitle: 'Move or Copy "{name}"?',
    explorerCrossMoveDialogBody:
      'You dropped "{name}" into "{target}" ({targetSource}), which belongs to a different folder source than "{originSource}".',
    explorerCrossMoveReadOnlyNote:
      'Origin source "{originSource}" is Read-Only, so moving is disabled. You can still copy it here.',
    explorerCrossMoveMoveButton: "Move Here",
    explorerCrossMoveCopyButton: "Copy Here",
    explorerLinkPromptDialogTitle: 'Update incoming links for "{name}"?',
    explorerLinkPromptDialogBody:
      "Found {links} incoming link(s) across {files} writable file(s) pointing to this item.",
    explorerLinkPromptReadOnlyNote:
      "{count} additional link(s) inside Read-Only folders will be left untouched.",
    explorerLinkPromptUpdateButton: "Update Links",
    explorerLinkPromptSkipButton: "Keep Existing Links",
    settingsVaultPlacementLegend: "Vault New File Placement",
    settingsVaultPlacementActiveFolder: "Same folder as active file",
    settingsVaultPlacementActiveFolderHint:
      "Creates new notes and folders beside the currently active file or selected folder (falls back to Vault default when read-only).",
    settingsVaultPlacementAlwaysDefault: "Always Vault default folder",
    settingsVaultPlacementAlwaysDefaultHint:
      "Always creates new top-level notes and folders inside the Vault's default writable folder.",
    settingsVaultDefaultSourceLabel: "Default writable target source",
    settingsLinkUpdatePolicyLabel: "Automatically update internal links",
    settingsLinkUpdatePolicyAlways: "Always update links",
    settingsLinkUpdatePolicyAsk: "Ask when links exist",
    settingsLinkUpdatePolicyNever: "Never update links",
    settingsLinkUpdatePolicyHint:
      "Controls whether renaming or moving files automatically rewrites Markdown and [[wikilink]] references in writable folders.",
    statusSynced: "Synced",
    statusRelocated: "Relocated",
    statusMissing: "Missing",
    statusStale: "Stale",
    statusOffline: "Offline on this device",
    locateMovedFolder: "Locate Moved Folder",
    mapFoldersDialogTitle: "Map Folders on This Device",
    mapFoldersDialogSubtitle:
      "Some external folders in this Vault are stored elsewhere on another device or drive. Map them to a folder on this device, or keep them offline—your shared Vault file stays untouched while notes, annotations, and graph assertions keep working.",
    mapFoldersUnresolvedSection: "Folders needing attention",
    mapFoldersManagedSection: "Device folder settings",
    mapFoldersEmptyReady:
      "All folders in this Vault are resolved or intentionally kept offline on this device.",
    mapFoldersStateUnmapped: "Needs folder mapping",
    mapFoldersStateMissing: "Folder missing on disk",
    mapFoldersStateOffline: "Offline on this device",
    mapFoldersStateMapped: "Mapped on this device",
    mapFoldersStateResolved: "Available",
    mapFoldersManifestHintLabel: "Expected location",
    mapFoldersLocalOverrideLabel: "Mapped on this device",
    mapFoldersLocateButton: "Locate local folder...",
    mapFoldersChangeButton: "Change folder...",
    mapFoldersKeepOfflineButton: "Keep offline on this device",
    mapFoldersKeepAllOfflineButton: "Keep all offline",
    mapFoldersClearOverrideButton: "Reset",
    mapFoldersDoneButton: "Done",
    mapFoldersOpenButton: "Map Folders on This Device",
    mapFoldersManageButton: "Manage Device Folders",
    mapFoldersDeviceNote:
      "Choices here apply only to this device and are saved locally without editing your shared Vault manifest.",
    commandCmdMapFolders: "Vault: Map Folders on This Device",
    evidenceSectionTitle: "QCCE Grounded Evidence Inspector",
    evidenceSectionSubtitle:
      "Verify K-5 UTF-8 byte spans, SHA-256 digests, and spatial visual anchors before jumping to source.",
    evidenceFilterAriaLabel: "Filter evidence cards by verification status",
    evidenceFilterAll: "All",
    evidenceFilterGrounded: "Grounded",
    evidenceFilterRelocated: "Relocated",
    evidenceFilterStale: "Stale",
    evidenceStatusGrounded: "Grounded",
    evidenceStatusRelocated: "Relocated",
    evidenceStatusStale: "Stale",
    evidenceHashLabel: "K-5 SHA-256",
    evidenceMovedFromPrefix: "Moved from",
    evidenceTargetNote: "Markdown Note",
    evidenceTargetVisual: "Visual Reader",
    evidenceJumpActionPrefix: "Jump to Source",
    evidenceStaleGuidance:
      "The source text changed or its K-5 digest no longer matches. Verify citations to inspect updated spans.",
    evidenceRelocatedGuidance:
      "This source was moved on disk. Locate the moved folder to restore synced grounding.",
    evidenceEmptyFilter: "No evidence cards match the selected status filter.",
    evidenceVerifyInlineButton: "Verify Grounded Citations",
    evidenceLocateInlineButton: "Locate Moved Folder",
    recoveryRegionLabel: "Vault health and recovery actions",
    recoveryHeading: "Vault Recovery & Verification",
    recoveryLocateFolderButton: "Locate Moved Folder",
    recoveryRebuildCacheButton: "Rebuild Search & Thumbnail Cache",
    recoveryVerifyCitationsButton: "Verify Grounded Citations",
    recoveryDismissBanner: "Dismiss notice",
    recoveryLocateSuccess:
      "Moved folders were re-linked and relocated evidence cards are now synced.",
    recoveryCacheRebuilt:
      "Search index and visual thumbnail cache were rebuilt locally.",
    recoveryCitationsVerifiedOk:
      "All note citations verified against the active K-5 UTF-8 buffer.",
    recoveryCitationsStaleDetected:
      "Verification finished: one or more citations need review because the document buffer changed.",
    settingsOpenButton: "Settings & Plugins",
    settingsAirGapHeaderBadge: "Air-Gapped",
    settingsDialogTitle: "Workbench Settings & Plugins",
    settingsCloseButton: "Close",
    settingsNavAriaLabel: "Settings sections",
    settingsNavAppearance: "Appearance & Fonts",
    settingsNavEditor: "Editor & Files",
    settingsNavHotkeys: "Hotkeys",
    settingsNavPrivacy: "Privacy, Cost & AI",
    settingsNavPlugins: "Plugins (.kvpkg)",
    settingsNavHardware: "Hardware & Diagnostics",
    settingsNavProviders: "AI Providers",
    settingsProvidersSection: "AI Providers",
    settingsProvidersIntro:
      "Manage built-in and plugin LLM provider bindings for Agent Chat and L1 extraction. Secrets stay in the OS keychain and are referenced only by opaque key references.",
    settingsProvidersAirGapNotice:
      "Air-Gapped mode is active: cloud providers are blocked while local and intranet endpoints remain available.",
    settingsActiveProviderLabel: "Active Provider",
    settingsActiveProviderNone:
      "No configured provider (fallback: Built-in Local / Ollama)",
    settingsProviderListHeading: "Configured Providers",
    settingsProviderEmptyState:
      "No provider bindings configured yet. Use Add Provider to connect a local Ollama runner or an OpenAI-compatible endpoint.",
    settingsProviderActiveBadge: "Active",
    settingsProviderKindLabel: "Provider Kind",
    settingsProviderKindBuiltin: "Built-in",
    settingsProviderKindPlugin: "Plugin",
    settingsProviderIdLabel: "Provider ID",
    settingsProviderIdPlaceholder: "local-ollama",
    settingsProviderLabelLabel: "Display Label",
    settingsProviderLabelPlaceholder: "Local Ollama",
    settingsProviderEndpointLabel: "Endpoint URL",
    settingsProviderEndpointPlaceholder: "http://127.0.0.1:11434/v1",
    settingsProviderModelLabel: "Model ID",
    settingsProviderModelPlaceholder: "qwen2.5-coder",
    settingsProviderTierLabel: "Deployment Tier",
    settingsProviderTierLocal: "Local-only",
    settingsProviderTierIntranet: "Intranet-only",
    settingsProviderTierCloud: "Cloud",
    settingsProviderTierInvalid: "Invalid URL",
    settingsProviderCredentialRefLabel: "Credential Key Ref",
    settingsProviderCredentialRefPlaceholder:
      "kveria.provider.default.local-ollama",
    settingsProviderCredentialMissing: "Key not stored in OS keychain",
    settingsProviderCredentialStored: "Key stored in OS keychain",
    settingsProviderCredentialUnconfigured: "No credential configured",
    settingsProviderSecretLabel: "API Key / Token",
    settingsProviderSecretPlaceholder: "Enter secret to store in OS keychain",
    settingsProviderSecretHint:
      "Secrets are sent only to the host CredentialVault and never saved in profile.json or renderer state.",
    settingsProviderStoreCredentialButton: "Store Key in OS Keychain",
    settingsProviderCredentialDeleteButton: "Delete Stored Key",
    settingsProviderAddButton: "Add Provider",
    settingsProviderEditButton: "Edit",
    settingsProviderRemoveButton: "Remove",
    settingsProviderSetActiveButton: "Set Active",
    settingsProviderSaveButton: "Save Provider",
    settingsProviderCancelButton: "Cancel",
    settingsProviderFormAddTitle: "Add Provider",
    settingsProviderFormEditTitle: "Edit Provider",
    settingsProviderSavedNotice: "Provider binding saved.",
    settingsProviderRemovedNotice: "Provider binding removed.",
    settingsProviderActiveNotice: "Active provider updated.",
    settingsProviderCredentialStoredNotice: "Credential stored in OS keychain.",
    settingsProviderCredentialDeletedNotice: "Stored credential removed.",
    settingsProviderErrorDuplicateId: "A provider with this ID already exists.",
    settingsProviderErrorIdRequired: "Provider ID is required.",
    settingsProviderErrorInvalidId:
      "Use 1–64 letters, digits, or . _ : - characters, starting with a letter or digit.",
    settingsProviderErrorModelRequired: "Model ID is required.",
    settingsProviderErrorEndpointRequired: "Endpoint URL is required.",
    settingsProviderErrorInvalidUrl: "Enter a valid HTTP or HTTPS URL.",
    settingsProviderErrorUnsupportedScheme:
      "Only http:// and https:// endpoints are supported.",
    settingsProviderErrorEmbeddedCredentials:
      "Remove embedded username/password from the URL; use a credential reference instead.",
    settingsProviderErrorCredentialRefInvalid:
      "Credential reference must match the vault keyRef format.",
    settingsProviderErrorAirGapBlocked:
      "Cloud providers are blocked while Air-Gapped mode is active.",
    settingsProviderErrorAirGapActiveBlocked:
      "This cloud provider cannot be activated while Air-Gapped mode is active.",
    settingsProviderErrorSaveFailed: "Unable to save provider settings.",
    settingsProviderErrorKeychainUnavailable:
      "OS keychain encryption is unavailable; refusing to store secrets.",
    settingsProviderErrorSecretRequired:
      "Enter an API key or token before storing it.",
    settingsPluginProvidersHeading: "Plugin-Provided LLM Providers",
    settingsPluginProvidersEmpty:
      "No active plugin LLM providers. Enable and consent to a plugin below to expose its providers.",
    settingsPluginProvidersPendingHint:
      "Plugin providers appear after activation and consent.",
    settingsPluginProviderAddButton: "Add as Provider",
    settingsPluginProviderStateLabel: "State",
    settingsPluginProviderOfflineBadge: "Offline",
    settingsProviderPluginConsentHint:
      "Enable the plugin and approve its permissions in Settings → Plugins before using its LLM provider.",
    settingsProviderPresetLabel: "Provider Preset",
    settingsProviderPresetCustom: "Custom (enter manually)",
    settingsProviderPresetCategoryPopular: "Popular",
    settingsProviderPresetCategoryGateway: "Gateways & Cloud APIs",
    settingsProviderPresetCategoryChina: "China Providers",
    settingsProviderPresetCategoryLocal: "Local & Intranet Runtimes",
    settingsProviderPresetCategoryEnterprise: "Enterprise Clouds",
    settingsProviderPresetLabelOpenai: "OpenAI",
    settingsProviderPresetLabelOpenrouter: "OpenRouter",
    settingsProviderPresetLabelOpencodeZen: "OpenCode Zen",
    settingsProviderPresetLabelSiliconflowCn: "SiliconFlow (China)",
    settingsProviderPresetLabelSiliconflowGlobal: "SiliconFlow (Global)",
    settingsProviderPresetLabelDashscope: "Alibaba Cloud Bailian / DashScope",
    settingsProviderPresetLabelMoonshotKimi: "Moonshot Kimi",
    settingsProviderPresetLabelZhipuGlm: "Zhipu GLM",
    settingsProviderPresetLabelDeepseek: "DeepSeek",
    settingsProviderPresetLabelGroq: "Groq",
    settingsProviderPresetLabelMistral: "Mistral AI",
    settingsProviderPresetLabelXai: "xAI",
    settingsProviderPresetLabelTogetherAi: "Together AI",
    settingsProviderPresetLabelFireworksAi: "Fireworks AI",
    settingsProviderPresetLabelCerebras: "Cerebras",
    settingsProviderPresetLabelNvidiaNim: "NVIDIA NIM",
    settingsProviderPresetLabelOllamaCloud: "Ollama Cloud",
    settingsProviderPresetLabelLocalOllama: "Local Ollama",
    settingsProviderPresetLabelLmStudio: "LM Studio",
    settingsProviderPresetLabelVllmIntranet: "vLLM (Intranet)",
    settingsProviderPresetLabelAwsBedrock: "AWS Bedrock (OpenAI-compatible)",
    settingsProviderPresetLabelGoogleVertex:
      "Google Vertex AI (OpenAI-compatible)",
    settingsProviderPresetLabelAzureAiFoundry:
      "Azure AI Foundry / Azure OpenAI v1",
    settingsProviderPresetHintApiKey:
      "Enter your API key below to store it in the OS keychain, and adjust the model ID if your account uses a different one.",
    settingsProviderPresetHintOpenrouter:
      "Use a provider/model ID (for example openai/gpt-4o-mini) and store an OpenRouter API key below.",
    settingsProviderPresetHintLocalNoKey:
      "No credential key is required. Start the local OpenAI-compatible server and keep the endpoint on localhost or your intranet.",
    settingsProviderPresetHintBedrockRegion:
      "Replace us-east-1 with your Bedrock region, then store a Bedrock API key or SigV4-compatible gateway token below.",
    settingsProviderPresetHintVertexProject:
      "Replace YOUR_PROJECT and the location with your Google Cloud project and region, then store a short-lived Google OAuth access token below and re-enter it after expiry.",
    settingsProviderPresetHintAzureResource:
      "Replace YOUR_RESOURCE with your Azure resource name, then store an Azure API key below and use the deployment/model name.",
    settingsAppearanceSection: "Appearance & Fonts",
    settingsNavGraph: "Graph & Canvas",
    settingsGraphSection: "Graph & Canvas",
    settingsGraphIntro:
      "Configure global Graph colors, node sizes, force layout physics, background decoration, Canvas defaults, and Ink brushes. Changes apply live to open Graph scenes and persist in your profile.",
    settingsGraphResetAll: "Reset Graph & Canvas defaults",
    settingsGraphResetGraph: "Reset Graph",
    settingsGraphResetCanvas: "Reset Canvas & Ink",
    settingsGraphPreviewLabel: "Live style preview",
    settingsGraphPreviewSummary:
      "{preset} preset · {pattern} background · {lodLow}× LOD start",
    settingsGraphColorHint:
      "Use token:<role>, #rrggbb, rgb(), or rgba(). Arbitrary CSS is rejected.",
    settingsGraphColorInvalid:
      "Invalid color. Use token:<role>, #hex, rgb(), or rgba().",
    settingsGraphValueRange: "Allowed range: {min} to {max}",
    settingsGraphValueInvalid: "Enter a number between {min} and {max}.",
    settingsGraphNodeHeading: "Node Style & Size",
    settingsGraphEdgeHeading: "Edges, TMS & Labels",
    settingsGraphClusterHeading: "Cluster Hulls",
    settingsGraphPhysicsHeading: "Graph Physics",
    settingsGraphBackgroundHeading: "Background & Motion",
    settingsGraphCanvasHeading: "Canvas & Ink",
    settingsGraphPresetLabel: "Physics Preset",
    settingsGraphPresetBalanced: "Balanced",
    settingsGraphPresetCompact: "Compact",
    settingsGraphPresetSpacious: "Spacious",
    settingsGraphPresetCalm: "Calm",
    settingsGraphPresetCustom: "Custom",
    settingsGraphColorNodeDocument: "Document nodes (L0)",
    settingsGraphColorNodeEvidence: "Evidence nodes",
    settingsGraphColorNodeEntity: "Entity nodes (L1)",
    settingsGraphColorNodeTag: "Tag nodes",
    settingsGraphColorNodeSelection: "Selected node fill",
    settingsGraphColorNodeHighlight: "Highlight / active ring",
    settingsGraphColorEdgeDocLink: "Document link edges",
    settingsGraphColorEdgeCitation: "Citation edges",
    settingsGraphColorEdgeAssertion: "Assertion edges",
    settingsGraphColorEdgeIdentityLink: "Identity link edges",
    settingsGraphColorEdgeTag: "Tagged edges",
    settingsGraphColorEdgeValid: "Valid TMS edges",
    settingsGraphColorEdgeNeedsReview: "Needs-review TMS edges",
    settingsGraphColorEdgeInvalidated: "Invalidated TMS edges",
    settingsGraphColorEdgeHighlight: "Highlighted edges",
    settingsGraphColorClusterFolder: "Folder cluster hull",
    settingsGraphColorClusterFileGroup: "File group cluster hull",
    settingsGraphColorClusterDefault: "Neutral cluster fill",
    settingsGraphColorLabelDefault: "Node labels",
    settingsGraphColorLabelMuted: "Muted labels",
    settingsGraphColorLabelCluster: "Cluster labels",
    settingsGraphColorLabelEdge: "Edge predicate labels",
    settingsGraphNodeL0Size: "L0 node size",
    settingsGraphNodeL1Size: "L1 node size",
    settingsGraphNodeMinSize: "Minimum node size",
    settingsGraphNodeMaxSize: "Maximum node size",
    settingsGraphNodeDegreeScale: "Degree growth factor",
    settingsGraphNodeOpacity: "Node opacity",
    settingsGraphNodeTintFillOpacity: "Tinted fill opacity",
    settingsGraphNodeNeutralFillOpacity: "Neutral fill opacity",
    settingsGraphNodeStrokeWidth: "Node stroke width",
    settingsGraphNodeActiveStrokeWidth: "Active stroke width",
    settingsGraphEdgeWidth: "Edge width",
    settingsGraphEdgeHighlightedWidth: "Highlighted edge width",
    settingsGraphEdgeNeedsReviewWidth: "Needs-review edge width",
    settingsGraphEdgeOpacity: "Edge opacity",
    settingsGraphEdgeHighlightedOpacity: "Highlighted edge opacity",
    settingsGraphEdgeDimmedOpacity: "Dimmed edge opacity",
    settingsGraphEdgeInvalidatedOpacity: "Invalidated edge opacity",
    settingsGraphEdgeDashDocLink: "Document link dash",
    settingsGraphEdgeDashCitation: "Citation dash",
    settingsGraphEdgeDashAssertion: "Assertion dash",
    settingsGraphEdgeDashIdentityLink: "Identity link dash",
    settingsGraphEdgeDashTag: "Tag edge dash",
    settingsGraphEdgeDashNeedsReview: "Needs-review dash",
    settingsGraphEdgeDashInvalidated: "Invalidated dash",
    settingsGraphDashSolid: "Solid",
    settingsGraphDashShortDash: "Short dash",
    settingsGraphDashDashed: "Dashed",
    settingsGraphDashDotted: "Dotted",
    settingsGraphDashLongDash: "Long dash",
    settingsGraphLabelNodeSize: "Node label size",
    settingsGraphLabelClusterSize: "Cluster label size",
    settingsGraphLabelEdgeSize: "Edge label size",
    settingsGraphLabelMaxChars: "Label truncation length",
    settingsGraphLodLowZoom: "Low LOD zoom threshold",
    settingsGraphLodHighZoom: "High LOD zoom threshold",
    settingsGraphClusterPadding: "Cluster padding",
    settingsGraphClusterCornerRadius: "Cluster corner radius",
    settingsGraphClusterFillOpacity: "Cluster fill opacity",
    settingsGraphClusterNeutralFillOpacity: "Neutral cluster fill opacity",
    settingsGraphClusterStrokeOpacity: "Cluster stroke opacity",
    settingsGraphClusterStrokeWidth: "Cluster stroke width",
    settingsGraphPhysicsRepulsion: "Repulsion",
    settingsGraphPhysicsLinkDistance: "Link distance",
    settingsGraphPhysicsLinkStrength: "Link strength",
    settingsGraphPhysicsCenterStrength: "Center gravity",
    settingsGraphPhysicsCollisionRadius: "Collision radius",
    settingsGraphPhysicsCollisionStrength: "Collision strength",
    settingsGraphPhysicsVelocityDecay: "Velocity decay",
    settingsGraphPhysicsTheta: "Barnes-Hut theta",
    settingsGraphPhysicsAlphaDecay: "Alpha decay",
    settingsGraphPhysicsAlphaMin: "Alpha minimum",
    settingsGraphPhysicsSeed: "Simulation seed",
    settingsGraphPhysicsMaxNodes: "Max simulated nodes",
    settingsGraphBackgroundPattern: "Background pattern",
    settingsGraphBackgroundPatternNone: "None",
    settingsGraphBackgroundPatternGrid: "Grid only",
    settingsGraphBackgroundPatternDecorative: "Decorative",
    settingsGraphBackgroundShowGrid: "Show grid",
    settingsGraphBackgroundShowParticles: "Show particles",
    settingsGraphBackgroundShowAstrolabe: "Show astrolabe overlay",
    settingsGraphBackgroundOpacity: "Background opacity",
    settingsGraphBackgroundGridSize: "Grid spacing",
    settingsGraphBackgroundMajorGridEvery: "Major line every N",
    settingsGraphBackgroundParticleCount: "Particle count",
    settingsGraphBackgroundParticleSize: "Particle size",
    settingsGraphBackgroundAnimateParticles: "Animate particles",
    settingsGraphBackgroundPointerRepulsion: "Pointer repulsion",
    settingsGraphBackgroundMotionPolicy: "Motion policy",
    settingsGraphMotionSystem: "Respect system reduced motion",
    settingsGraphMotionReduce: "Always reduce motion",
    settingsGraphMotionFull: "Allow full motion",
    settingsGraphCanvasGridSize: "Canvas grid size",
    settingsGraphCanvasShowGrid: "Show canvas grid",
    settingsGraphCanvasSnapToGrid: "Snap to grid",
    settingsGraphCanvasDefaultNodeSize: "Default canvas node size",
    settingsGraphCanvasDefaultNodeColor: "Default canvas node color",
    settingsGraphCanvasBackground: "Canvas background",
    settingsGraphInkActiveBrush: "Active Ink brush",
    settingsGraphInkBrushPen: "Pen",
    settingsGraphInkBrushHighlighter: "Highlighter",
    settingsGraphInkBrushEraser: "Eraser",
    settingsGraphInkColorPen: "Pen color",
    settingsGraphInkColorHighlighter: "Highlighter color",
    settingsGraphInkColorEraser: "Eraser color",
    settingsGraphInkSize: "{brush} size",
    settingsGraphInkOpacity: "{brush} opacity",
    settingsLocaleLabel: "Interface Language",
    settingsThemeLabel: "Color Theme",
    settingsPluginThemesLabel: "Plugin Themes",
    settingsPluginThemeSourceFormat: "From {plugin}",
    settingsPluginThemeAppearanceLight: "Light",
    settingsPluginThemeAppearanceDark: "Dark",
    settingsPluginThemeAppearanceBoth: "Light & Dark",
    settingsPluginThemeFallbackWarning:
      "The selected plugin theme is unavailable. Using the built-in theme instead.",
    settingsThemeSystem: "Follow System",
    settingsThemeLight: "Light Paper",
    settingsThemeDark: "Dark Graphite",
    settingsThemeObsidian: "Obsidian Violet",
    settingsThemeMidnight: "Midnight Ocean",
    settingsThemeSepia: "Warm Sepia",
    settingsThemeRose: "Rose Quartz",
    settingsThemeNord: "Nord Frost",
    settingsThemeTokyoNight: "Tokyo Night",
    settingsThemeGruvbox: "Gruvbox Warm",
    settingsThemeCatppuccin: "Catppuccin Mocha",
    settingsThemeSolarized: "Solarized Light",
    settingsThemeEverforest: "Everforest Pine",
    settingsAccentSeedLabel: "Material 3 Accent Seed",
    settingsAccentIndigo: "Indigo",
    settingsAccentBlue: "Blue",
    settingsAccentTeal: "Teal",
    settingsAccentEmerald: "Emerald",
    settingsAccentRose: "Rose",
    settingsAccentAmber: "Amber",
    settingsAccentSlate: "Slate",
    settingsUiFontPresetLabel: "UI Font Preset",
    settingsUiFontCustomLabel: "Custom UI Font Stack",
    settingsUiFontSizeLabel: "UI Font Size",
    settingsEditorFontPresetLabel: "Editor Font Preset",
    settingsEditorFontCustomLabel: "Custom Editor Font Stack",
    settingsEditorFontSizeLabel: "Editor Font Size",
    settingsEditorLineHeightLabel: "Editor Line Height",
    settingsEditorWidthLabel: "Readable Line Width",
    settingsEditorWidthNarrow: "Narrow",
    settingsEditorWidthMedium: "Medium",
    settingsEditorWidthWide: "Wide",
    settingsMonoFontPresetLabel: "Monospace / Terminal Font",
    settingsMonoFontCustomLabel: "Custom Monospace Font Stack",
    settingsMonoFontSizeLabel: "Monospace Font Size",
    settingsDensityLabel: "Interface Density",
    settingsDensityComfortable: "Comfortable",
    settingsDensityCompact: "Compact",
    settingsCornerStyleLabel: "Corner Style",
    settingsCornerSharp: "Sharp",
    settingsCornerM3: "Material 3",
    settingsCornerPill: "Pill",
    settingsMotionSpeedLabel: "Animation & Motion Speed",
    settingsMotionSnappy: "Snappy (Fast)",
    settingsMotionStandard: "Standard",
    settingsMotionSlow: "Expressive (Slow)",
    settingsMotionReduced: "Reduced Motion",
    settingsEditorSection: "Editor & Files",
    settingsDefaultViewModeLabel: "Default View Mode",
    settingsViewModeLivePreview: "Live Preview",
    settingsViewModeSource: "Source Mode",
    settingsViewModeReading: "Reading View",
    settingsAutoSaveLabel: "Auto-Save Notes",
    settingsShowInlineTitleLabel: "Show Inline Note Title",
    settingsShowLineNumbersLabel: "Show Line Numbers",
    settingsAutoPairBracketsLabel: "Auto-Pair Brackets & Quotes",
    settingsSpellcheckLabel: "Enable Spellcheck",
    settingsVimModeLabel: "Vim Modal Preview",
    settingsAttachmentsHeading: "Vault Attachments & Pasted Images",
    settingsAttachmentStorageModeLabel: "Attachment Storage Location",
    settingsAttachmentModeRelativeAssets:
      "Relative ./assets/ subfolder next to note (Recommended)",
    settingsAttachmentModeSameFolder: "Same folder as active note (./)",
    settingsAttachmentModeVaultAssets: "Vault-managed assets/ folder",
    settingsCompressOversizedImagesLabel:
      "Compress oversized pasted images to WebP",
    settingsCompressOversizedImagesHint:
      "Converts large PNG/JPEG/BMP clipboard bitmaps (> 512 KiB) to WebP locally before saving.",
    settingsFindUnusedAttachmentsButton: "Find unused attachments",
    settingsFindUnusedAttachmentsScanning: "Scanning attachments...",
    settingsUnusedAttachmentsEmpty:
      "All scanned attachments are referenced by Vault notes.",
    settingsUnusedAttachmentsSummaryFormat:
      "{unused} unused of {scanned} attachments ({bytes} reclaimable)",
    settingsUnusedAttachmentsReadOnlyNotice:
      "Non-destructive scan only — no files were modified or deleted.",
    commandCmdFindUnusedAttachments: "Vault: Find unused attachments",
    explorerUnusedAttachmentsButton: "Unused assets",
    settingsHotkeysSection: "Hotkeys",
    settingsHotkeysDescription:
      "Customize workbench shortcuts. Collisions across global or overlapping scopes are highlighted immediately.",
    settingsHotkeysResetButton: "Reset Defaults",
    settingsHotkeysConflictAlert: "Shortcut conflict detected",
    settingsHotkeysCommandLabel: "Command",
    settingsHotkeysWhenLabel: "Scope",
    settingsHotkeysChordLabel: "Shortcut Chord",
    settingsPrivacySection: "Privacy & Cost Governance",
    settingsAirGapLabel: "Air-Gapped / Intranet-Only Mode",
    settingsAirGapDescription:
      "Disables external cloud model providers and remote cloud ACP endpoints.",
    settingsAirGapActiveNotice:
      "Cloud providers and external cloud ACP agents are disabled while Air-Gapped mode is active.",
    settingsConfirmThresholdLabel: "Confirmation Threshold (USD)",
    settingsTurnCapLabel: "Per-Turn Budget Cap (USD)",
    settingsAgentRuntimeLabel: "Interactive Agent Runtime",
    settingsRuntimeBuiltIn: "Built-in Local Agent",
    settingsRuntimeExternalAcp:
      "External ACP (Local/Intranet Only when Air-Gapped)",
    settingsPluginsSection: "Installed Plugins & Local .kvpkg Bundles",
    settingsPluginRuntimeLabel: "Runtime",
    settingsPluginLicenseLabel: "License",
    settingsPluginDigestLabel: "SHA-256",
    settingsPluginCapabilitiesLabel: "Capabilities",
    settingsPluginTogglePrefix: "Toggle Plugin",
    settingsPluginFaultHealthy: "Fault Isolation: Healthy",
    settingsPluginFaultDegraded: "Fault Isolation: Degraded",
    settingsPluginFaultDisabled: "Fault Isolation: Disabled",
    settingsPluginStatusActive: "Active",
    settingsPluginStatusDisabled: "Disabled",
    settingsPluginStatusConsentRequired: "Needs Consent",
    settingsPluginStatusEscalationPaused: "Paused — Permission Upgrade",
    settingsPluginStatusError: "Error",
    settingsPluginRetryButton: "Retry",
    settingsPluginReviewConsentButton: "Review Permissions",
    settingsPluginEmptyState:
      "No .kvpkg plugins installed yet. Import a local .kvpkg bundle below.",
    settingsPluginVaultOverrideLabel: "Enabled in active Vault",
    settingsPluginErrorPrefix: "Activation error",
    settingsPluginActivatedNotice: "Plugin activated in isolated runtime.",
    settingsPluginDisabledNotice: "Plugin disabled and runtime torn down.",
    settingsPluginContributesLabel: "Extensions",
    unsupportedFormatTitle: "Unsupported Core File Format",
    unsupportedFormatDescription:
      "This file format is handled by optional plugins rather than the core Markdown and PDF/media workbench.",
    unsupportedFormatOpenExternallyHint:
      "Install or enable an optional FileViewer / CustomPanel plugin (.kvpkg) to preview this format inside Kveria.",
    unsupportedFormatPluginHintPrefix: "Available plugin viewer",
    unsupportedFormatOpenPluginManager: "Open Plugin Manager",
    unsupportedFormatSourceConfined:
      "This viewer plugin is active, but restricted from accessing this SourceRef.",
    pluginViewerLoading: "Rendering plugin panel...",
    pluginViewerErrorTitle: "Plugin Viewer Fault",
    pluginViewerRetryButton: "Retry Viewer",
    pluginViewerPanelBadge: "Plugin Viewer",
    canvasLinkedViewRefreshDirty:
      "Save or discard unsaved changes before refreshing this linked canvas view.",
    canvasLinkedViewSourceUnavailable:
      "Bound source file is unavailable in this Vault.",
    canvasLinkedViewRefreshFailed: "Unable to refresh the linked canvas view.",
    canvasProjectionLoading: "Projecting Canvas view from plugin...",
    canvasProjectionErrorTitle: "Canvas Projection Unavailable",
    canvasProjectionRetryButton: "Retry Projection",
    pluginViewerEmptyTree: "No structured elements reported.",
    agentProviderPluginBadge: "Plugin",
    pluginConsentDialogTitle: "Review Plugin Permissions",
    pluginConsentEscalationTitle: "Permission Upgrade Paused",
    pluginConsentInitialBanner:
      "Review the plain-language permissions requested by this plugin before enabling it.",
    pluginConsentEscalationBanner:
      "This plugin update requested additional permissions and was paused automatically until you approve them.",
    pluginConsentAddedHeading: "Added Permissions",
    pluginConsentNewBadge: "New",
    pluginConsentPreviousHeading: "Previously Approved Permissions",
    pluginConsentRequestedHeading: "Requested Permissions",
    pluginConsentOfflineNote:
      "Offline guarantee: plugins cannot make network requests during activation.",
    pluginConsentApproveButton: "Approve & Enable",
    pluginConsentCancelButton: "Cancel",
    settingsImportKvpkgHeading: "Import Local .kvpkg",
    settingsImportKvpkgPathLabel: "Local .kvpkg bundle filename or path",
    settingsImportKvpkgPathPlaceholder: "my-reader-addon.kvpkg",
    settingsImportKvpkgButton: "Import Local .kvpkg",
    settingsImportKvpkgPickerLabel: "Choose .kvpkg plugin package",
    settingsImportKvpkgBrowseNative: "Browse .kvpkg...",
    settingsImportKvpkgSuccess:
      "Local .kvpkg plugin bundle registered in sandboxed list.",
    settingsHardwareSection: "Hardware & Diagnostics",
    settingsHardwareToggleLabel: "GPU Hardware Acceleration",
    settingsHardwareToggleDescription:
      "Uses Vulkan/Wayland/GPU rasterization for crisp scrolling and PDF/canvas rendering.",
    settingsHardwareRestartHint:
      "Preference saved. Restart Kveria Desktop to apply Chromium GPU flags.",
    settingsGpuCompositingLabel: "Compositing",
    settingsGpuWebglLabel: "WebGL",
    settingsGpuVideoDecodeLabel: "Video Decode",
    settingsGpuVulkanLabel: "Vulkan",
    settingsGpuEnabledLabel: "GPU Accelerated",
    settingsGpuDisabledLabel: "Software Fallback",
    settingsDoctorButton: "Run Vault Doctor",
    settingsDoctorHint:
      "Checks SQLite ledger integrity, KVCS horizons, and UTF-8 K-5 citation offsets.",
    settingsMcpSection: "MCP & Agent Diagnostics",
    settingsMcpHint:
      "Live status for the Kveria Local MCP server and /mcp client connections. Error summaries are K-10 redacted and never include source text, prompts, credentials, or host paths.",
    settingsMcpRefreshButton: "Refresh MCP Status",
    settingsMcpRefreshing: "Refreshing...",
    settingsMcpUnavailable: "MCP status is unavailable in this host.",
    settingsMcpGlobalEnabled: "Global MCP/Plugin Switch: Enabled",
    settingsMcpGlobalDisabled: "Global MCP/Plugin Switch: Disabled",
    settingsMcpAirGapOn: "Air-Gapped: Intranet Only",
    settingsMcpAirGapOff: "Air-Gapped: Off",
    settingsMcpLocalHeading: "Local MCP Server",
    settingsMcpLocalStatusRunning: "Running",
    settingsMcpLocalStatusDisabled: "Disabled",
    settingsMcpLocalStatusError: "Error",
    settingsMcpLocalStatusUnavailable: "Unavailable",
    settingsMcpLocalDisabledHint:
      "No Local MCP server is active in this desktop session. ACP sessions and `kveria mcp serve` start scoped servers on demand.",
    settingsMcpTransportLabel: "Transport",
    settingsMcpTransportNone: "None",
    settingsMcpTransportStdio: "stdio",
    settingsMcpVaultLabel: "Vault",
    settingsMcpClientIdLabel: "Client",
    settingsMcpReadOnlyBadge: "Read-only",
    settingsMcpReadWriteBadge: "Read/Write proposals",
    settingsMcpCapabilitiesLabel: "Allowlisted capabilities",
    settingsMcpToolsLabel: "Allowlisted tools",
    settingsMcpNoneListed: "None",
    settingsMcpConnectionsHeading: "/mcp Client Connections",
    settingsMcpConnectionsEmpty:
      "No external /mcp client connections are attached.",
    settingsMcpConnectionsTruncated: "Showing the first {count} connections.",
    settingsMcpConnectionStatusConnected: "Connected",
    settingsMcpConnectionStatusDisconnected: "Disconnected",
    settingsMcpConnectionStatusError: "Error",
    settingsMcpConnectionTargetLabel: "Target",
    settingsMcpConnectionCapabilityLabel: "Capability",
    settingsMcpConnectionAttachedLabel: "Attached",
    settingsMcpRecentErrorsHeading: "Recent Error Summaries",
    settingsMcpRecentErrorsEmpty: "No recent MCP errors.",
    settingsMcpErrorsTruncated:
      "Showing the most recent {count} redacted errors.",
    settingsMcpErrorSourceLocal: "Local MCP",
    settingsMcpErrorSourceClient: "/mcp client",
    settingsMcpGeneratedAtLabel: "Updated",
    headerToggleSidebar: "Toggle Explorer Sidebar",
    headerToggleInspector: "Toggle Document Inspector",
    headerSaveButton: "Save",
    headerSavedBadge: "Saved",
    headerUnsavedBadge: "Unsaved",
    headerGpuPillEnabled: "GPU: Accelerated",
    headerGpuPillDisabled: "GPU: Software",
    headerNewNoteButton: "New Note",
    headerOpenFolderButton: "Open Vault Folder",
    emptyOpenLocalFolderButton: "Open Local Folder as Vault",
    emptyCreateVaultButton: "Create New Vault",
    emptyCreateVaultPlaceholder: "research-vault",
    emptyCreateVaultSubmit: "Create Vault",
    onboardingBrowseFolderButton: "Browse Vault Folder",
    onboardingSelectedFolderLabel: "Selected Vault folder",
    inspectorPanelTitle: "Document Inspector",
    inspectorOutlineHeading: "Note Outline",
    inspectorOutlineEmpty: "Add Markdown headings (#) to build an outline.",
    inspectorMediaOutlineEmpty:
      "Outline is available for Markdown notes. Backlinks and Properties still describe this visual document.",
    inspectorStatsHeading: "Note Statistics",
    inspectorStatsWords: "Words",
    inspectorStatsChars: "Characters",
    inspectorStatsBytes: "UTF-8 Bytes",
    inspectorStatsLines: "Lines",
    inspectorGroundHeading: "Active K-5 Grounding",
    inspectorGroundEmpty: "No grounded K-5 evidence cards yet.",
    inspectorVaultHeading: "Active Vault",
    inspectorVaultSourcesCount: "Source folders",
    inspectorNoVault:
      "Open a Vault to inspect document outline, backlinks, and properties.",
    documentInspectorTablistLabel: "Document Inspector sections",
    documentInspectorTabOutline: "Outline",
    documentInspectorTabBacklinks: "Backlinks",
    documentInspectorTabProperties: "Properties",
    documentInspectorBacklinksHeading: "Backlinks ({count})",
    documentInspectorBacklinksEmpty: "No notes link to this document yet.",
    documentInspectorBacklinkOpen: "Open source note",
    documentInspectorPropertiesHeading: "Document Properties",
    documentInspectorPropPath: "Path",
    documentInspectorPropType: "Type",
    documentInspectorPropDocId: "Document ID",
    documentInspectorPropSource: "Source",
    documentInspectorPropStatus: "Status",
    documentInspectorPropHeadings: "Headings",
    documentInspectorPropLinks: "Outgoing links",
    documentInspectorPropUnavailable: "Unavailable",
    documentInspectorTypeNote: "Markdown note",
    documentInspectorTypeMedia: "Media",
    contextInspectorTitle: "Context Inspector",
    contextInspectorRedactToggle: "Redact Content",
    contextInspectorRedactedOn: "Content redacted",
    contextInspectorRedactedOff: "Content visible locally",
    contextInspectorRefresh: "Refresh context telemetry",
    contextInspectorLoading: "Loading context telemetry...",
    contextInspectorEmpty:
      "No context snapshots recorded for this session yet.",
    contextInspectorLayer1Title: "Layer 1 · Summary",
    contextInspectorLayer1Subtitle:
      "Plain-language cited notes, estimated vs. actual cost, and cache hit savings.",
    contextInspectorLayer2Title: "Layer 2 · Byte & Cache Audit",
    contextInspectorLayer2Subtitle:
      "Expand for Zone byte meters, hashes, pinned prompt revisions, compaction timeline, and raw preview.",
    contextInspectorCitedSpansHeading: "Cited note spans ({count})",
    contextInspectorCitedSpansEmpty: "No cited note spans recorded.",
    contextInspectorEstimatedCost: "Estimated cost",
    contextInspectorActualCost: "Actual cost",
    contextInspectorCacheSavings: "Cache hit savings",
    contextInspectorCachedTokensFormat:
      "{cached} cached / {input} input tokens",
    contextInspectorAcpReportedUsage: "ACP Reported Usage",
    contextInspectorAcpManaged: "[External Subscription / ACP Managed]",
    contextInspectorLocalFree: "$0.00 (Local / Intranet)",
    contextInspectorNoCostData: "No cost reported",
    contextInspectorNotReported: "Not reported",
    contextInspectorRuntimeBuiltin: "Built-in Agent",
    contextInspectorRuntimeAcp: "External ACP",
    contextInspectorOpenStandalone: "Open Standalone Panel",
    contextInspectorClose: "Close",
    contextInspectorTurnSelectorLabel: "Inspect turn",
    contextInspectorTurnButtonFormat: "Turn {turn}",
    contextInspectorZoneMetersHeading: "Zone Byte Meters",
    contextInspectorZone1a: "Zone 1a (Protocol + Tools)",
    contextInspectorZone1b: "Zone 1b (Policy Rules)",
    contextInspectorZone2: "Zone 2 (Snapshot)",
    contextInspectorZone3: "Zone 3 (Dialogue)",
    contextInspectorZoneBytesFormat: "{used} / {budget} B",
    contextInspectorZoneUnbudgeted: "{used} B (no budget)",
    contextInspectorZone1Sha: "Zone 1 SHA-256",
    contextInspectorRevisionHeading: "Prompt Revisions",
    contextInspectorPinnedRevision: "Pinned revision",
    contextInspectorActiveRevision: "Active revision",
    contextInspectorPendingRevision: "Next-boundary revision",
    contextInspectorRevisionNone: "None",
    contextInspectorRevisionParent: "Parent",
    contextInspectorRevisionDiffFormat:
      "+{added} / -{removed} lines ({unchanged} unchanged)",
    contextInspectorRevisionRollback: "Rollback to this revision",
    contextInspectorRevisionActiveBadge: "Active",
    contextInspectorRevisionPinnedBadge: "Pinned to session",
    contextInspectorRevisionPendingBadge: "Pending boundary",
    contextInspectorRevisionRulesHidden: "Rule text hidden by Redact Content.",
    contextInspectorRollbackNoticeFormat: "Rolled back to {revision}",
    contextInspectorCompactionTimelineHeading: "Compaction & Spill Timeline",
    contextInspectorCompactionEmpty: "No compaction or spill events recorded.",
    contextInspectorCompactionActionNone: "None",
    contextInspectorCompactionActionCompact: "Compact",
    contextInspectorCompactionActionSpill: "Spill",
    contextInspectorCompactionActionTruncate: "Truncate",
    contextInspectorCompactionSummaryFormat:
      "{before} B → {after} B · freed {freed} B",
    contextInspectorCacheComparisonHeading:
      "Local Estimate vs Provider Cache Report",
    contextInspectorEstimatedInputTokens: "Estimated input tokens",
    contextInspectorProviderCachedTokens: "Provider cached_tokens",
    contextInspectorProviderInputTokens: "Provider input tokens",
    contextInspectorProviderOutputTokens: "Provider output tokens",
    contextInspectorCacheRatioFormat: "Cache read ratio: {percent}%",
    contextInspectorRawTextHeading: "Raw Prompt Preview",
    contextInspectorRawTextRedacted:
      "Raw prompt preview is hidden while Redact Content is on.",
    contextInspectorRawTextMissing:
      "No raw prompt preview blob is stored for this turn.",
    contextInspectorRawTextCollapsedHint:
      "Collapsed by default. Expand to view cross-document prompt text (secrets and host paths remain scrubbed).",
    contextInspectorToolCallsHeading: "Tool Activity ({count})",
    contextInspectorContextRefsHeading: "ContextRef Handoffs ({count})",
    contextInspectorAcpLayer2Notice:
      "Byte-level Zone meters are available for Built-in Agent only. Showing honest Vault/MCP activity summary for this ACP session.",
    contextInspectorAcpActivityHeading: "Vault/MCP Activity",
    contextInspectorAcpAdapterLabel: "Adapter",
    contextInspectorAcpTouchedDocsFormat: "Touched documents: {count}",
    contextInspectorAcpToolActivityFormat: "Tool calls: {count}",
    contextInspectorAcpNoByteTelemetry:
      "Byte-level Zone telemetry is not reported by ACP adapters.",
    contextInspectorSnapshotMetadataHeading: "Snapshot Metadata",
    contextInspectorByteCountsFormat: "{bytes} B · {hash}",
    commandPaletteTitle: "Command Palette",
    commandPaletteQuickOpenTitle: "Quick Open Vault Note",
    commandPaletteSearchLabel: "Search commands or Vault notes",
    commandPaletteSearchPlaceholder: "Type a command, setting, or note name...",
    commandPaletteQuickOpenPlaceholder: "Search notes by title or path...",
    commandPaletteEmpty: "No matching commands or notes.",
    commandPaletteCategoryAction: "Action",
    commandPaletteCategoryNote: "Note",
    commandPaletteCategoryTab: "View",
    commandPaletteNewTabButton: "New Tab",
    commandPaletteQuickOpenHint: "Enter: active tab · Shift+Enter: new tab",
    commandCmdVaultGrep: "Search Across Vault (Grep)",
    headerVaultGrepHint: "Vault Grep ({shortcut})",
    vaultGrepTitle: "Vault Grep Search",
    vaultGrepSearchLabel: "Search Vault files",
    vaultGrepSearchPlaceholder:
      "Search text or bounded regex across Vault files...",
    vaultGrepSearchButton: "Search",
    vaultGrepSearching: "Searching...",
    vaultGrepModeLiteral: "Literal",
    vaultGrepModeRegex: "Regex .*",
    vaultGrepCaseSensitive: "Case Aa",
    vaultGrepEmptyPrompt:
      "Enter a literal phrase or bounded regex to search across Vault files.",
    vaultGrepNoMatches: "No matches found.",
    vaultGrepSummaryFormat: "{shown} matches ({files} files searched)",
    vaultGrepTruncatedNote: "Showing first {shown} of {total} matches",
    vaultGrepSkippedFormat: "Skipped {binary} binary · {oversize} >4 MiB",
    vaultGrepOpenNewTab: "New Tab",
    vaultGrepLocationLabel: "Line {line}, Col {col} · UTF-8 byte {byte}",
    vaultGrepMaxMatchesLabel: "Limit",
    vaultGrepContextLinesLabel: "Context",
    vaultGrepGroupByFile: "Group by file",
    vaultGrepLoadMore: "Load more ({remaining} remaining)",
    vaultGrepLoadingMore: "Loading more...",
    vaultGrepFileMatchCount: "{count}",
    vaultGrepWholeWord: "Word \\b",
    vaultGrepSourceScopeLabel: "Source",
    vaultGrepAllSources: "All sources",
    vaultGrepIncludeGlobsLabel: "Include",
    vaultGrepIncludeGlobsPlaceholder: "e.g. **/*.md, docs/**",
    vaultGrepExcludeGlobsLabel: "Exclude",
    vaultGrepExcludeGlobsPlaceholder: "e.g. **/archive/**",
    vaultGrepRecentSearches: "Recent",
    vaultGrepClearHistory: "Clear",
    vaultGrepPinResults: "Pin",
    vaultGrepPinnedTitle: "Pinned search: {query} ({count})",
    vaultGrepUnpinResults: "Unpin",
    searchTierQuickOpen: "Quick Open",
    searchTierExactText: "Exact Text",
    searchTierAskVault: "Ask Vault",
    searchTierGroupLabel: "Search modes",
    searchAskInsteadButton: "Ask Your Vault Instead",
    qcceQueryLabel: "Ask your vault a question",
    qcceQueryPlaceholder:
      "Ask a question or search concepts across your vault...",
    qcceQuerySubmitButton: "Ask",
    qcceQuerySearching: "Searching...",
    qcceQueryResetButton: "Reset",
    qcceLocalCostBadge: "$0 · Local Query",
    qcceLocalCostTooltip: "Runs locally with zero AI model spend.",
    qcceL0FallbackBanner:
      "Keyword match only (semantic graph not extracted yet)",
    qcceL1PartialBanner:
      "Partial semantic extraction — some matching notes used keyword fallback",
    qcceCoverageL0Tag: "L0 Keyword",
    qcceCoverageL1Tag: "L1 Grounded",
    qcceFilterToggleButton: "Filters",
    qcceFilterPopoverLabel: "Evidence query options",
    qcceFilterAsOfLabel: "Point in time (As-of)",
    qcceFilterAsOfPlaceholder: "Latest (or YYYY-MM-DD / step #)",
    qcceFilterAsOfHint: "Leave blank to query the latest state.",
    qcceFilterMaxResultsLabel: "Max results",
    qcceFilterApplyButton: "Apply",
    qcceFilterResetButton: "Reset to latest (20)",
    qcceSynthesizeButton: "Synthesize with AI",
    qcceSynthesizeLocalEstimate: "Est. ~{tokens} tokens · $0 Local",
    qcceSynthesizeCloudEstimate: "Est. ~{tokens} tokens · ~${cost}",
    qcceSynthesizeAirGappedNote: "Air-Gapped · Local Queue Only",
    qcceSynthesizeHandoffNotice:
      "Prepared {count} grounded evidence cards for AI synthesis. Review and submit in Agent Multiplexer.",
    qcceEmptyQueryResult: 'No matching evidence found for "{query}".',
    qcceEmptyQueryHint:
      "Try fewer keywords, clear the point-in-time filter, or switch to Exact Text.",
    qcceMetaSummaryFormat: "{count} evidence cards · Point #{seq}",
    l1ExtractDialogTitle: "Review L1 Semantic Extraction",
    l1ExtractDialogDescription:
      "No model runs until you confirm. Raw code and spreadsheet files stay L0-indexed and are excluded by default.",
    l1ExtractScopeLabel: "Scope",
    l1ExtractEligibleCountLabel: "Eligible documents",
    l1ExtractExcludedCountLabel: "Excluded documents",
    l1ExtractExcludedHeading: "Excluded from L1 extraction",
    l1ExtractExcludedEmpty: "No documents are excluded in this scope.",
    l1ExtractExcludedReasonCode: "Raw code file (L0 only)",
    l1ExtractExcludedReasonSpreadsheet: "Spreadsheet (L0 only)",
    l1ExtractExcludedReasonOther: "Excluded by policy (L0 only)",
    l1ExtractEstimateLabel: "Upfront cost estimate",
    l1ExtractProviderLabel: "Provider",
    l1ExtractCostLocalNote: "Free local/intranet model — $0 estimated spend.",
    l1ExtractCostPaidNote:
      "Metered provider — spend occurs only after you confirm below.",
    l1ExtractAutoToggleLabel: "Auto-extract new files",
    l1ExtractAutoToggleDescription:
      "Only available for free local/intranet models. Paid cloud extraction is never started automatically on file drop.",
    l1ExtractAutoDisabledPaidNote:
      "Disabled because the active provider is a paid or cloud model.",
    l1ExtractCancelButton: "Cancel",
    l1ExtractConfirmButton: "Extract documents",
    l1ExtractConfirmCountFormat: "Extract {count} documents",
    l1ExtractRunningLabel: "Extracting...",
    l1ExtractEmptyPlanNote:
      "No eligible documents are pending extraction in this scope.",
    l1ExtractNoProviderNote:
      "No LLM provider is configured. Configure a provider before running paid extraction.",
    l1ExtractAirGapBlocked:
      'Cloud provider "{provider}" is blocked while Air-Gapped mode is active. Select a local or intranet provider to run L1 extraction.',
    l1ExtractScopeVaultLabel: "Entire Vault",
    l1ExtractScopeQueryHitsLabel: "{count} query hit documents",
    l1ExtractPromptTitleFormat:
      "{count} matching documents are not L1-extracted yet",
    l1ExtractPromptBody:
      "Answer now from bounded L0 text spans at $0, or extract these hit documents first.",
    l1ExtractPromptAnswerNowButton: "Answer now from L0 text spans ($0)",
    l1ExtractPromptExtractButton: "Extract {count} hit docs (est. {estimate})",
    l1ExtractPromptEstimatingLabel: "Estimating...",
    l1ExtractPromptDismissLabel: "Dismiss",
    l1ExtractResultNoticeFormat:
      "L1 extraction finished: {processed} processed, {failed} failed.",
    l1ExtractErrorNoticeFormat: "L1 extraction failed: {message}",
    l1ExtractLocalFreeBadge: "$0 (Local / Intranet)",
    l1ExtractPaidBadgeFormat: "~${min}–${max}",
    l1ExtractRetryButton: "Retry",
    l1ExtractContextAction: "Extract L1 (Semantic)...",
    commandCmdQcceSearch: "Search: Ask Vault (Evidence Search)",
    agentsSynthesisQueueTitle: "Prepared Evidence Synthesis Prompt",
    agentsSynthesisQueueSubtitle:
      "Review the grounded evidence context below before invoking any model.",
    agentsSynthesisQueueManualNote:
      "No model was called automatically — explicit approval is required before sending.",
    agentsSynthesisQueueDismiss: "Clear Context",
    emptyOpenFolderPlaceholder: "/path/to/local/notes-folder",
    emptyOpenFolderSubmit: "Open Folder",
    emptyOpenManifestPlaceholder: "/path/to/my-vault.vault.jsonc",
    emptyOpenManifestSubmit: "Open Vault",
    settingsOptionCustom: "Custom",
    settingsStateOn: "ON",
    settingsStateOff: "OFF",
    settingsGpuStateEnabled: "enabled",
    settingsGpuStateDisabled: "disabled",
    settingsGpuStateUnavailable: "unavailable",
    editorReadingModeBadge: "Reading Mode",
    commandCmdSwitchNotes: "Switch to Knowledge View",
    commandCmdSwitchReader: "Switch to Multimodal Reader",
    readerCompanionNoteExported: "Companion note exported to {path}",
    readerCompanionNoteExportFailed: "Unable to export the companion note.",
    readerAnnotationSaveFailed: "Unable to save portable visual annotation.",
    readerAnchorLinkCopied: "Anchor link copied to clipboard.",
    readerAnchorJumpFailed: "Unable to jump to the visual anchor.",
    readerVisualDocumentLoadFailed: "Unable to load the visual document.",
    readerPdfDocumentLoadFailed: "Unable to render this PDF document.",
    readerEbookUnsupported: "This ebook format is not supported.",
    readerEbookEncrypted:
      "This ebook is encrypted or DRM-protected and cannot be opened.",
    readerEbookCorrupt: "This ebook file is corrupt or malformed.",
    readerEbookOversized: "This ebook is too large to open in the Reader.",
    readerEbookLimitExceeded:
      "This ebook exceeds Reader safety limits and cannot be opened.",
    readerEbookEmpty: "No readable content was found in this ebook.",
    readerEbookParseFailed: "Unable to parse this ebook document.",
    commandCmdSwitchEvidence: "Switch to QCCE Evidence",
    commandCmdSwitchAgents: "Switch to Agent Multiplexer",
    commandCmdNewNote: "Create New Note",
    commandCmdSaveNote: "Save Active Note",
    commandCmdOpenFolderVault: "Open Local Folder as Vault",
    commandCmdToggleTheme: "Cycle Color Theme",
    commandCmdToggleSidebar: "Toggle Vault Explorer Sidebar",
    commandCmdToggleInspector: "Toggle Document Inspector Sidebar",
    commandCmdOpenContextInspector: "Open Context Inspector Panel",
    commandCmdToggleVim: "Toggle Vim Preview Mode",
    commandCmdToggleLivePreview: "Toggle Markdown Live Preview",
    commandCmdToggleTerminal: "Toggle Agent PTY Drawer",
    commandCmdToggleReaderFullscreen: "Toggle Fullscreen Reading",
    commandCmdOpenSettings: "Open Workbench Settings & Plugins",
    agentsTabTitle: "Agent Multiplexer & Governance",
    agentsTabBody:
      "Coordinate isolated agent terminals while enforcing per-turn budget caps and Air-Gap boundaries.",
    agentsRuntimeLabel: "Active Runtime",
    agentsAirGapStatusOn: "Air-Gapped: External Cloud Blocked",
    agentsAirGapStatusOff: "Standard Policy: Confirmation Threshold Active",
    vimCommandInputLabel: "Vim preview command input",
    wmSplitRight: "Split Right",
    wmSplitDown: "Split Down",
    wmPopOutFloating: "Pop Out Floating",
    wmSendToScratchpad: "Send to Scratchpad",
    wmZoomPane: "Zoom Pane",
    wmRestorePane: "Restore Pane",
    wmUndoLayout: "Undo Layout",
    wmRedoLayout: "Redo Layout",
    wmCloseSplit: "Close Split",
    wmCloseTab: "Close Tab",
    wmDockBack: "Dock Back",
    wmScratchpadButton: "Scratchpad",
    wmScratchpadTitle: "Scratchpad Special Workspace",
    wmScratchpadEmpty:
      "No stashed panels yet. Send any pane tab here for instant recall.",
    wmScratchpadRecall: "Recall to Workspace",
    wmDockZoneCenter: "Center: New Tab",
    wmDockZoneLeft: "Left Split",
    wmDockZoneRight: "Right Split",
    wmDockZoneTop: "Top Split",
    wmDockZoneBottom: "Bottom Split",
    wmResizeLeftSidebar: "Resize Vault Explorer sidebar",
    wmResizeRightInspector: "Resize Document Inspector sidebar",
    wmResizeSplitDivider: "Resize split pane divider",
    wmFloatingClose: "Close Floating Window",
    wmFloatingWindowBadge: "Floating Surface",
    wmPaneTabsLabel: "Pane tabs",
    wmPaneActionsLabel: "Pane layout actions",
    settingsWorkspaceWmHeading: "Window Manager & Split Compositor",
    settingsWmModKeyLabel: "Workspace Gesture Mod Key",
    settingsWmModKeyAlt: "Alt (Option)",
    settingsWmModKeyMeta: "Super / Meta (Cmd)",
    settingsWmDragToDockLabel: "Enable Drag-to-Split Dock Zones",
    settingsWmGestureHint:
      "Hold Mod + Left-Drag on a pane to move/dock, Mod + Right-Drag to resize in 2D, and Mod + Shift + S to toggle Scratchpad.",
    errorCodeSourceNotFound:
      "That source folder could not be found at its previous location. Use Locate Moved Folder to re-link it.",
    errorCodeSourceReadOnly:
      "This folder is attached as Read-Only and cannot be modified.",
    errorCodeVaultNotFound:
      "The selected Vault manifest could not be opened. Check that the Vault directory is still available.",
    errorCodePluginBundleInvalid:
      "The selected file is not a valid .kvpkg plugin bundle. Choose an unmodified .kvpkg package without traversal segments.",
    errorCodeCapabilityDenied:
      "This action was blocked by the sandbox capability policy.",
    errorCodeRateLimited:
      "Requests were paused due to rate limits. Wait briefly before retrying.",
    errorCodeOffline:
      "Network access is unavailable or blocked by Air-Gapped mode. Local Vault operations remain available.",
    errorCodeSaveConflict:
      "This note was modified or removed on disk by another process. Reload or resolve changes before saving.",
    errorFallbackGeneric:
      "The operation could not be completed. Review your Vault sources and try again.",
    profileAvatarButtonLabel: "Profile Avatar & Appearance",
    profileAvatarSectionLabel: "Profile Avatar",
    profileAvatarInitialsLabel: "Initials",
    profileAvatarAccentLabel: "Avatar Accent",
    emojiPickerSearchLabel: "Search emojis offline",
    emojiPickerSearchPlaceholder:
      "Search by name or slug (e.g. rocket, book)...",
    emojiPickerQuickPicksLabel: "Quick picks",
    emojiPickerEmpty: "No emojis match your search.",
    emojiPickerUploadImage: "Upload PNG / JPEG / WEBP / GIF",
    emojiPickerCompressingLabel: "Optimizing image...",
    emojiPickerInvalidImageError:
      "Choose a PNG, JPEG, or WEBP up to 10 MB, or a GIF under 180 KB (SVG is disabled).",
    emojiPickerReset: "Reset to Default",
    emojiPickerCategoryTabsLabel: "Emoji categories",
    emojiPickerCategoryAll: "All",
    emojiPickerCategorySmileys: "Smileys",
    emojiPickerCategoryPeople: "People",
    emojiPickerCategoryAnimals: "Nature",
    emojiPickerCategoryFood: "Food",
    emojiPickerCategoryTravel: "Travel",
    emojiPickerCategoryActivities: "Activities",
    emojiPickerCategoryObjects: "Objects",
    emojiPickerCategorySymbols: "Symbols",
    emojiPickerCategoryFlags: "Flags",
    emojiPickerGridLabel: "Emoji catalog",
    emojiPickerCountFormat: "{count} emojis",
    colorPaletteNativeLabel: "Custom color picker",
    colorPaletteHexLabel: "Hex color",
    colorPaletteHexInvalid: "Enter a valid hex color like #6366f1.",
    explorerModeTabsLabel: "Vault Explorer views",
    explorerModeTree: "Tree",
    explorerModeClusters: "Clusters",
    explorerModeGraph: "Knowledge Graph",
    explorerCustomizeItem: "Customize",
    explorerCustomizeTitle: "Customize icon & accent",
    explorerAccentTagLabel: "Accent tag",
    explorerAccentDefault: "Default",
    explorerAssignGroups: "Groups",
    explorerAssignGroupsTitle: "Assign to virtual groups",
    explorerNoGroupsYet: "No virtual groups yet. Create one in Clusters mode.",
    clustersNewGroupButton: "+ New Group",
    clustersGroupNameLabel: "Group name",
    clustersGroupNamePlaceholder: "Reading List",
    clustersGroupEmojiLabel: "Group emoji",
    clustersGroupColorLabel: "Group color",
    clustersGroupCreateSubmit: "Create Group",
    clustersDeleteGroup: "Delete group",
    clustersUnassignItem: "Remove from group",
    clustersUngroupedHeading: "Ungrouped items",
    clustersAssignToGroupLabel: "Assign to group",
    clustersEmptyGroup: "No items assigned to this group yet.",
    graphRegionLabel: "2D Knowledge Graph",
    graphMode2d: "2D",
    graphStatsFormat: "{nodes} nodes · {edges} links",
    graphEmpty:
      "Open a Vault with notes or groups to render the 2D knowledge graph.",
    graphFilterPlaceholder: "Filter nodes or #tags...",
    graphZoomIn: "Zoom in",
    graphZoomOut: "Zoom out",
    graphFitView: "Fit all nodes",
    graphReheatLayout: "Re-heat 2D layout",
    graphShowOrphans: "Orphans",
    graphShowTags: "#Tags",
    graphInteractionLegend:
      "Left-drag node: move & pin · Drag background: pan · Wheel: zoom · Click: open · Right-click: menu",
    graphClearFocus: "Show all",
    graphFocusedNeighborsNotice: "Focused on 1-hop neighbors",
    graphMenuLabel: "Graph node actions",
    graphMenuOpenTab: "Open Tab",
    graphMenuSplitRight: "Split Right",
    graphMenuSplitDown: "Split Down",
    graphMenuPopOut: "Pop Out Floating",
    graphMenuCustomize: "Customize Icon/Color",
    graphMenuAddToGroup: "Add to Group",
    graphMenuFocusNeighbors: "Focus Neighbors",
    graphMenuPinPosition: "Pin position",
    graphMenuUnpinPosition: "Unpin position",
    graphLayerGroupLabel: "Graph layers",
    graphLayerL0: "L0 Docs ($0)",
    graphLayerL1: "L1 Claims",
    graphLayerBoth: "L0 + L1",
    graphScopeGlobal: "Global",
    graphScopeLocal: "Local",
    graphDepthFormat: "{hops}-hop",
    graphShowInvalidated: "Show invalidated history",
    graphCoverageL0Only: "L0 Only · $0",
    graphCoverageL1Partial: "L1 Partial",
    graphCoverageL1Complete: "L1 Complete",
    graphAsOfButton: "As-of",
    graphAsOfHead: "HEAD",
    graphAsOfCommitLabel: "Commit #",
    graphAsOfTimestampLabel: "Date / Time",
    graphAsOfHorizonLabel: "Horizon",
    graphAsOfReset: "Reset to HEAD",
    graphLegendHeading: "TMS & LAYER LEGEND",
    graphLegendValid: "L0 Link / VALID (IN)",
    graphLegendNeedsReview: "NEEDS_REVIEW",
    graphLegendInvalidated: "INVALIDATED (OUT)",
    graphProvenanceTitle: "Provenance & Evidence",
    graphProvenanceJump: "Jump to Source",
    graphProvenanceClose: "Close provenance",
    graphProvenanceStatusValid: "VALID (IN)",
    graphProvenanceStatusNeedsReview: "NEEDS REVIEW",
    graphProvenanceStatusInvalidated: "INVALIDATED (OUT)",
    graphProvenanceCommit: "Commit",
    graphProvenanceSpan: "K-5 Span",
    graphProvenanceNoQuote: "No inline quote recorded for this link.",
    graphMenuJumpProvenance: "Jump to Provenance",
    editorReadingModeSwitchToReading: "Reading View",
    editorReadingModeEmpty: "This note is empty.",
    editorMathRenderError: "TeX formula fallback",
    editorSlashHint: "Type / for headings, formatting, or lists",
    editorSlashMenuLabel: "Markdown formatting menu",
    windowMinimize: "Minimize window",
    windowMaximize: "Maximize window",
    windowRestore: "Restore window",
    windowClose: "Close window",
    topbarNewTab: "New tab",
    ribbonLabel: "Primary workspace ribbon",
    ribbonFiles: "Files & Clusters",
    ribbonSearch: "Search & Grep",
    ribbonGraph: "2D Knowledge Graph",
    ribbonPalette: "Command Palette",
    ribbonScratchpad: "Scratchpad",
    ribbonTerminal: "Agent PTY Drawer",
    ribbonSettings: "Settings & Plugins",
    explorerVaultSwitcherLabel: "Switch or open Vault",
    vaultRestoreMissingNotice:
      "Your last Vault manifest could not be found. It may have been moved or deleted. Open the Vault manifest again to recover it.",
    vaultRestoreInvalidNotice:
      "Your last Vault manifest is corrupt or failed validation. Open a valid Vault manifest again to recover your workspace.",
    vaultRestoreUnreadableNotice:
      "Your last Vault manifest could not be read. Check its permissions or open the manifest again to recover your workspace.",
    vaultRestoreMismatchNotice:
      "The saved Vault manifest no longer matches the last active Vault. Open the Vault manifest again to recover your workspace.",
    vaultRestoreDismissButton: "Dismiss",
    workbenchRecentVaultsTitle: "Recent Vaults",
    workbenchOpenRecentVaultLabel: "Open recent Vault: {vaultId}",
    explorerDropOverlayTitle: "Drop files or folders to reference",
    dropOverlayTitle: "Drop files or folders into the active Vault",
    dropOverlayHint:
      "Files are copied into a writable Vault folder; folders are attached as Vault sources in place.",
    dropImportSuccessFiles: "Imported {count} file(s) into the Vault.",
    dropImportSuccessFolders: "Attached {count} folder(s) as Vault sources.",
    dropImportSuccessMixed:
      "Imported {files} file(s) and attached {folders} folder(s).",
    dropImportErrorNoVault: "Open or create a Vault before dropping files.",
    dropImportErrorReadOnly:
      "The active Vault has no writable folder that can receive imported files.",
    dropImportErrorTooLarge:
      "One or more dropped files exceed the import size limit.",
    dropImportErrorInvalid:
      "One or more dropped items have an invalid or unsafe path.",
    dropImportErrorUnsupported:
      "Only regular files and folders can be imported; symbolic links and special files are rejected.",
    dropImportErrorNotFound:
      "One or more dropped items could not be found or read.",
    dropImportErrorFallback:
      "Could not import the dropped items. Check the Vault sources and try again.",
    dropImportStatusRegionLabel: "Vault drop import status",
    explorerLinkPathButton: "Link Path",
    statusBarLabel: "Workspace status bar",
    statusVaultReady: "Vault Ready",
    statusVaultWarningsFormat: "{count} vault alert(s)",
    statusBacklinksFormat: "{count} grounded",
    statusWordsFormat: "{count} words",
    statusCharsFormat: "{count} chars",
    statusGpuOn: "GPU On",
    statusGpuOff: "Software",
    statusLocalMode: "Local",
    agentChatTitle: "Agent Chat",
    agentProviderLabel: "Provider",
    agentAirGapProviderBlocked:
      'Cloud provider "{provider}" is blocked while Air-Gapped mode is active. Select a local or intranet provider to continue.',
    agentSessionLabel: "Session",
    agentNewSessionButton: "New Session",
    agentForkSessionButton: "Fork",
    agentHistoryRefreshButton: "Sync History",
    agentCancelRunButton: "Cancel",
    agentSendButton: "Send",
    agentComposerLabel: "Message or slash command",
    agentComposerPlaceholder:
      "Ask about your Vault, or type / for commands (/fork, /rewind, /compact, /skills, /goal)...",
    agentComposerCostFormat: "Est. ~{tokens} tokens · {badge}",
    agentComposerAcpCostFormat: "ACP est. ~{tokens} tokens · {badge}",
    agentSlashMenuLabel: "Agent slash commands",
    agentSlashUnsupportedBadge: "Built-in only",
    agentsRuntimeBuiltInGroup: "Built-in Agent",
    agentsRuntimeAcpGroup: "External ACP Agents",
    agentEmptyTitle: "Start a grounded Vault conversation",
    agentEmptyHint:
      "Responses cite verified K-5 note spans and render Markdown + LaTeX math. Use /fork to branch side-by-side.",
    agentUserBadge: "You",
    agentAssistantBadge: "Assistant",
    agentSystemBadge: "System",
    agentStreamingBadge: "Streaming",
    agentThinkingLabel: "Reasoning trace (ephemeral)",
    agentToolStatusRunning: "Running",
    agentToolStatusOk: "Done",
    agentToolStatusError: "Error",
    agentToolStatusDenied: "Denied",
    agentApprovalTitle: "Permission Request",
    agentApprovalTrustVaultMcp: "[Vault-Confined MCP Tool]",
    agentApprovalTrustExternalHost: "[External Agent Host Access]",
    agentApprovalApproveOnce: "Approve Once",
    agentApprovalAllowSession: "Allow Session",
    agentApprovalDeny: "Deny",
    agentApprovalResolvedPrefix: "Resolved",
    agentCanvasContextLabel: "Canvas context",
    agentCanvasContextClear: "Remove canvas context",
    agentCanvasContextSummaryFormat: "{title}: {summary}",
    agentCanvasContextNoSelection: "No selection",
    agentCitationsHeading: "Cited Sources ({count})",
    agentCitationJumpButton: "Jump to Quote",
    agentUsageActualFormat: "Actual: {tokens} tokens · ${cost}",
    agentUsageActualCachedFormat:
      "Actual: {tokens} tokens · ${cost} · cached_tokens: {cached}",
    agentContextBadgeLabel: "Context",
    agentContextBadgeTokensFormat: "{tokens} tok",
    agentContextPopoverLabel: "Context Inspector",
    agentForkedBadge: "Forked branch",
    agentGoalLabel: "Goal",
    agentSkillsLabel: "Skills",
    agentSynthesizeWithPromptButton: "Send Synthesis",
    externalReloadNotice: "Reloaded from disk",
    externalRelocatedNotice: "Note relocated on disk",
    externalConflictBannerTitle: "External change conflict",
    externalConflictBannerBody:
      "This file changed on disk while you have unsaved edits. Auto-save is paused until you resolve it.",
    externalConflictActionDiff: "Diff",
    externalConflictActionReload: "Reload from disk",
    externalConflictActionOverwrite: "Overwrite disk",
    externalConflictActionSaveCopy: "Save as copy",
    externalConflictDiffRegionLabel: "Local vs. disk line diff",
    externalConflictDiffLocalLabel: "Local buffer",
    externalConflictDiffDiskLabel: "Disk version",
    externalConflictDiffUnavailable:
      "Disk preview unavailable until file is readable.",
    externalConflictDiffIdentical:
      "Local buffer and disk content are identical.",
    externalConflictDiffTruncatedNotice:
      "Showing first {shown} of {total} diff lines.",
    externalConflictReloadedNotice: "Reloaded latest disk version",
    externalConflictSavedCopyNotice: "Saved conflict copy",
    externalDeletedBannerTitle: "File removed on disk",
    externalDeletedBannerBody:
      "This note no longer exists on disk. Your in-memory buffer is kept safe and auto-save is paused.",
    externalDeletedSaveBackButton: "Save back to disk",
    externalDeletedCloseButton: "Close",
    externalDeletedRestoredNotice: "Saved note back to disk",
  },
  "zh-CN": {
    explorerSectionLabel: "Vault 源文件与文件夹",
    explorerSearchLabel: "筛选 Vault 源文件",
    explorerSearchPlaceholder: "搜索笔记、媒体或文件夹...",
    explorerDropzoneLabel: "将文件夹或文件拖放到此 Vault",
    explorerDropzoneHint:
      "拖入笔记或 CBZ/PDF 媒体文件，或点击“添加文件夹 / 文件”。",
    explorerAddButton: "添加文件夹 / 文件",
    explorerManualPathLabel: "要链接的文件夹或文件路径",
    explorerManualPathPlaceholder: "notes/research-summary.md 或 chapter-2.cbz",
    explorerManualSubmit: "链接到 Vault",
    explorerManualCancel: "取消",
    explorerFilePickerLabel: "选择本地文件添加到 Vault",
    explorerNoMatches: "没有匹配筛选条件的 Vault 项目。",
    explorerExpandFolder: "展开文件夹",
    explorerCollapseFolder: "折叠文件夹",
    explorerNewNoteButton: "+ 新建笔记",
    explorerNewFileButton: "新建文件...",
    explorerNewFolderButton: "+ 新建文件夹",
    explorerQuickUntitledButton: "快速无标题",
    explorerOpenVaultButton: "打开 Vault",
    explorerNewNoteLabel: "新笔记文件名",
    explorerNewNotePlaceholder: "Untitled.md（留空则自动编号）",
    explorerNewFileLabel: "新建文件名（支持任意扩展名）",
    explorerNewFilePlaceholder: "notes.txt、config.json、diagram.mermaid",
    explorerNewFolderLabel: "新文件夹名称",
    explorerNewFolderPlaceholder: "Untitled（或文件夹名称）",
    explorerCreateSubmit: "创建",
    explorerRenameAction: "重命名",
    explorerRenameInputLabel: "重命名项目",
    explorerRenameEmptyError: "名称不能为空。",
    explorerRenameInvalidCharsError: '名称不能包含斜杠、".." 或系统保留字符。',
    explorerRenameCollisionError: "当前文件夹中已存在同名项目。",
    explorerAttachAccessLegend: "外部文件夹访问策略",
    explorerAttachAccessReadWrite: "读写 (Read & Write)",
    explorerAttachAccessReadWriteHint:
      "允许 Kveria 直接在此文件夹内创建与编辑笔记。",
    explorerAttachAccessReadOnly: "只读 (Read-Only)",
    explorerAttachAccessReadOnlyHint:
      "绝不修改或写入此文件夹；新建笔记将自动回退至 Vault 主目录 (./notes)。",
    explorerAttachBrowseFolderButton: "浏览文件夹...",
    explorerReadOnlyBadge: "只读",
    explorerPlacementLabel: "新建文件位置",
    explorerPlacementActiveFolder: "与当前打开文件同目录",
    explorerPlacementAlwaysDefault: "始终保存到 Vault 默认文件夹",
    explorerGroupAutoAttachHint: "将自动加入分组：{group}",
    explorerClusterNewNoteButton: "+ 笔记",
    explorerCreationWarningGlobHidden:
      '已在源 "{source}" 中创建 "{path}"，但因 includeGlobs / excludeGlobs 过滤规则而不会显示在索引树中。',
    explorerCreationWarningReadOnlyFallback:
      '当前目录为只读；已将 "{path}" 创建到 Vault 默认文件夹 "{source}"。',
    explorerCreationWarningLocationLabel: "磁盘保存路径",
    explorerMoreActionsLabel: "更多操作",
    explorerContextMenuLabel: "文件浏览器操作菜单",
    explorerDetachSourceAction: "从 Vault 分离文件夹",
    explorerDetachSourceLastTooltip: "Vault 至少需要保留一个已挂载的文件夹。",
    explorerTrashItemAction: "移至废纸篓",
    explorerTrashReadOnlyTooltip:
      "此文件夹以只读方式挂载，无法删除或修改文件。",
    explorerRemoveFromGroupAction: "从文件分组移除",
    explorerNotificationsRegionLabel: "文件浏览器通知",
    explorerLinkToastRenamedTitle: '已重命名 "{name}"',
    explorerLinkToastMovedTitle: '已移动 "{name}"',
    explorerLinkToastCopiedTitle: '已复制 "{name}"',
    explorerLinkToastSummary: "已更新 {files} 个文件中的 {links} 处引用链接。",
    explorerLinkToastZeroSummary: "无需更新引用链接。",
    explorerLinkToastReadOnlySkipped:
      "只读文件夹中有 {count} 处引用链接未做修改。",
    explorerLinkToastCloseButton: "关闭通知",
    explorerTrashDialogTitle: '确定将 "{name}" 移至废纸篓吗？',
    explorerTrashNonEmptyBody:
      "此文件夹包含 {count} 个项目。移至系统废纸篓后将从当前 Vault 中移除，直到您在系统废纸篓中恢复。",
    explorerTrashUnavailableTitle: '无法为 "{name}" 使用系统废纸篓',
    explorerTrashUnavailableBody:
      "当前环境不支持系统废纸篓。是否从磁盘永久删除此项目？此操作无法撤销。",
    explorerTrashConfirmButton: "移至废纸篓",
    explorerTrashPermanentButton: "永久删除",
    explorerDetachDialogTitle: '确定从 Vault 分离 "{name}" 吗？',
    explorerDetachDialogBody:
      "分离仅会从 Vault 清单中移除此文件夹引用，磁盘上的原始文件不会被删除。",
    explorerDetachConfirmButton: "分离文件夹",
    explorerCrossMoveDialogTitle: '移动还是复制 "{name}"？',
    explorerCrossMoveDialogBody:
      '您已将 "{name}" 拖放到 "{target}"（{targetSource}），该目录属于与 "{originSource}" 不同的物理文件夹源。',
    explorerCrossMoveReadOnlyNote:
      '源目录 "{originSource}" 为只读挂载，无法移动；您仍可将其复制到此处。',
    explorerCrossMoveMoveButton: "移动到此处",
    explorerCrossMoveCopyButton: "复制到此处",
    explorerLinkPromptDialogTitle: '是否更新指向 "{name}" 的引用链接？',
    explorerLinkPromptDialogBody:
      "在可写目录中检测到 {files} 个文件内共有 {links} 处链接指向此项目。",
    explorerLinkPromptReadOnlyNote:
      "只读文件夹中另有 {count} 处链接将保持原样不作修改。",
    explorerLinkPromptUpdateButton: "更新链接",
    explorerLinkPromptSkipButton: "保留原链接",
    settingsVaultPlacementLegend: "Vault 新建文件存放位置",
    settingsVaultPlacementActiveFolder: "与当前打开文件同目录",
    settingsVaultPlacementActiveFolderHint:
      "在当前活动文件或选中文件夹旁创建新笔记与文件夹（只读目录会自动回退至 Vault 默认目录）。",
    settingsVaultPlacementAlwaysDefault: "始终保存到 Vault 默认文件夹",
    settingsVaultPlacementAlwaysDefaultHint:
      "始终将新建顶层笔记和文件夹保存在 Vault 的默认可写目录中。",
    settingsVaultDefaultSourceLabel: "默认可写目标源",
    settingsLinkUpdatePolicyLabel: "重命名或移动时自动更新内部链接",
    settingsLinkUpdatePolicyAlways: "始终自动更新",
    settingsLinkUpdatePolicyAsk: "存在引用时询问",
    settingsLinkUpdatePolicyNever: "从不更新链接",
    settingsLinkUpdatePolicyHint:
      "控制重命名或移动文件时是否自动重写可写目录中的 Markdown 与 [[双链]] 引用。",
    statusSynced: "已同步",
    statusRelocated: "已重定位",
    statusMissing: "缺失",
    statusStale: "已过期",
    statusOffline: "本机离线",
    locateMovedFolder: "定位已移动文件夹",
    mapFoldersDialogTitle: "在此设备上映射文件夹",
    mapFoldersDialogSubtitle:
      "此 Vault 中的部分外部文件夹来自其他设备或外接驱动器。您可以为其指定本机文件夹，或在当前设备上保持离线——共享 Vault 清单不会被修改，您的笔记、批注和知识图谱仍可顺畅浏览。",
    mapFoldersUnresolvedSection: "需要处理的文件夹",
    mapFoldersManagedSection: "本机文件夹状态",
    mapFoldersEmptyReady:
      "此 Vault 中的所有文件夹均已在本机就绪，或已设为在本设备上保持离线。",
    mapFoldersStateUnmapped: "需要映射",
    mapFoldersStateMissing: "磁盘上未找到",
    mapFoldersStateOffline: "本机离线",
    mapFoldersStateMapped: "已在本机映射",
    mapFoldersStateResolved: "可用",
    mapFoldersManifestHintLabel: "清单预期位置",
    mapFoldersLocalOverrideLabel: "本机映射路径",
    mapFoldersLocateButton: "定位本地文件夹...",
    mapFoldersChangeButton: "更改文件夹...",
    mapFoldersKeepOfflineButton: "在此设备上保持离线",
    mapFoldersKeepAllOfflineButton: "全部保持离线",
    mapFoldersClearOverrideButton: "重置",
    mapFoldersDoneButton: "完成",
    mapFoldersOpenButton: "在此设备上映射文件夹",
    mapFoldersManageButton: "管理本机文件夹",
    mapFoldersDeviceNote:
      "此处的设置仅保存在当前设备本地，不会更改同步共享的 Vault 清单文件。",
    commandCmdMapFolders: "Vault：在此设备上映射文件夹",
    evidenceSectionTitle: "QCCE 可信证据检查器",
    evidenceSectionSubtitle:
      "在跳转至源文件前核验 K-5 UTF-8 字节偏移、SHA-256 摘要及视觉空间锚点。",
    evidenceFilterAriaLabel: "按验证状态筛选证据卡片",
    evidenceFilterAll: "全部",
    evidenceFilterGrounded: "已落地",
    evidenceFilterRelocated: "已重定位",
    evidenceFilterStale: "已过期",
    evidenceStatusGrounded: "已落地",
    evidenceStatusRelocated: "已重定位",
    evidenceStatusStale: "已过期",
    evidenceHashLabel: "K-5 SHA-256",
    evidenceMovedFromPrefix: "原路径",
    evidenceTargetNote: "Markdown 笔记",
    evidenceTargetVisual: "视觉阅读器",
    evidenceJumpActionPrefix: "跳转至源位置",
    evidenceStaleGuidance:
      "源文本已修改或其 K-5 摘要不再匹配。请运行引用核验以检查更新后的文本区间。",
    evidenceRelocatedGuidance:
      "该源文件在磁盘上已移动。请定位已移动的文件夹以恢复同步状态。",
    evidenceEmptyFilter: "当前状态筛选下暂无证据卡片。",
    evidenceVerifyInlineButton: "核验已落地引用",
    evidenceLocateInlineButton: "定位已移动文件夹",
    recoveryRegionLabel: "Vault 健康状态与修复操作",
    recoveryHeading: "Vault 修复与核验",
    recoveryLocateFolderButton: "定位已移动文件夹",
    recoveryRebuildCacheButton: "重建搜索与缩略图缓存",
    recoveryVerifyCitationsButton: "核验已落地引用",
    recoveryDismissBanner: "关闭提示",
    recoveryLocateSuccess:
      "已重新关联移动的文件夹，重定位的证据卡片已恢复同步。",
    recoveryCacheRebuilt: "已在本地重建搜索索引与视觉缩略图缓存。",
    recoveryCitationsVerifiedOk:
      "所有笔记引用均已通过当前 K-5 UTF-8 缓冲区核验。",
    recoveryCitationsStaleDetected:
      "核验完成：由于文档内容已变化，部分引用需要复核。",
    settingsOpenButton: "设置与插件",
    settingsAirGapHeaderBadge: "离线隔离",
    settingsDialogTitle: "工作台设置与插件管理",
    settingsCloseButton: "关闭",
    settingsNavAriaLabel: "设置分类导航",
    settingsNavAppearance: "外观与字体",
    settingsNavEditor: "编辑器与文件",
    settingsNavHotkeys: "快捷键",
    settingsNavPrivacy: "隐私、费用与 AI",
    settingsNavPlugins: "插件 (.kvpkg)",
    settingsNavHardware: "硬件与诊断",
    settingsNavProviders: "AI 模型提供方",
    settingsProvidersSection: "AI 模型提供方",
    settingsProvidersIntro:
      "管理用于 Agent 对话与 L1 语义抽取的内置及插件 LLM 模型提供方绑定。密钥仅保存在系统钥匙串中，配置仅保留不透明引用。",
    settingsProvidersAirGapNotice:
      "离线隔离模式已开启：云端提供方将被阻止，本地与内网接口仍可使用。",
    settingsActiveProviderLabel: "当前提供方",
    settingsActiveProviderNone: "尚未配置提供方（回退：内置本地 / Ollama）",
    settingsProviderListHeading: "已配置提供方",
    settingsProviderEmptyState:
      "尚未配置提供方绑定。点击“添加提供方”连接本地 Ollama 服务或 OpenAI 兼容接口。",
    settingsProviderActiveBadge: "当前使用",
    settingsProviderKindLabel: "提供方类型",
    settingsProviderKindBuiltin: "内置",
    settingsProviderKindPlugin: "插件",
    settingsProviderIdLabel: "提供方 ID",
    settingsProviderIdPlaceholder: "local-ollama",
    settingsProviderLabelLabel: "显示名称",
    settingsProviderLabelPlaceholder: "本地 Ollama",
    settingsProviderEndpointLabel: "接口地址 (URL)",
    settingsProviderEndpointPlaceholder: "http://127.0.0.1:11434/v1",
    settingsProviderModelLabel: "模型 ID",
    settingsProviderModelPlaceholder: "qwen2.5-coder",
    settingsProviderTierLabel: "部署层级",
    settingsProviderTierLocal: "仅本地 (local-only)",
    settingsProviderTierIntranet: "仅内网 (intranet-only)",
    settingsProviderTierCloud: "云端 (cloud)",
    settingsProviderTierInvalid: "无效 URL",
    settingsProviderCredentialRefLabel: "凭据引用 (credentialKeyRef)",
    settingsProviderCredentialRefPlaceholder:
      "kveria.provider.default.local-ollama",
    settingsProviderCredentialMissing: "钥匙串中尚未存储此密钥",
    settingsProviderCredentialStored: "密钥已保存在系统钥匙串",
    settingsProviderCredentialUnconfigured: "未配置凭据",
    settingsProviderSecretLabel: "API 密钥 / 令牌",
    settingsProviderSecretPlaceholder: "输入要保存到系统钥匙串的密钥",
    settingsProviderSecretHint:
      "密钥仅发送到主进程 CredentialVault，绝不会保存到 profile.json 或渲染器状态中。",
    settingsProviderStoreCredentialButton: "保存密钥到系统钥匙串",
    settingsProviderCredentialDeleteButton: "删除已存密钥",
    settingsProviderAddButton: "添加提供方",
    settingsProviderEditButton: "编辑",
    settingsProviderRemoveButton: "移除",
    settingsProviderSetActiveButton: "设为当前",
    settingsProviderSaveButton: "保存提供方",
    settingsProviderCancelButton: "取消",
    settingsProviderFormAddTitle: "添加提供方",
    settingsProviderFormEditTitle: "编辑提供方",
    settingsProviderSavedNotice: "提供方绑定已保存。",
    settingsProviderRemovedNotice: "提供方绑定已移除。",
    settingsProviderActiveNotice: "当前提供方已更新。",
    settingsProviderCredentialStoredNotice: "凭据已保存到系统钥匙串。",
    settingsProviderCredentialDeletedNotice: "已删除保存的凭据。",
    settingsProviderErrorDuplicateId: "已存在相同 ID 的提供方。",
    settingsProviderErrorIdRequired: "请填写提供方 ID。",
    settingsProviderErrorInvalidId:
      "请使用以字母或数字开头的 1–64 位字母、数字或 . _ : - 字符。",
    settingsProviderErrorModelRequired: "请填写模型 ID。",
    settingsProviderErrorEndpointRequired: "请填写接口地址。",
    settingsProviderErrorInvalidUrl: "请输入有效的 HTTP 或 HTTPS URL。",
    settingsProviderErrorUnsupportedScheme:
      "仅支持 http:// 与 https:// 接口地址。",
    settingsProviderErrorEmbeddedCredentials:
      "请移除 URL 中内嵌的用户名/密码，改用凭据引用。",
    settingsProviderErrorCredentialRefInvalid:
      "凭据引用必须符合钥匙串 keyRef 格式。",
    settingsProviderErrorAirGapBlocked:
      "离线隔离模式开启时无法使用云端模型提供方。",
    settingsProviderErrorAirGapActiveBlocked:
      "离线隔离模式开启时无法启用该云端模型提供方。",
    settingsProviderErrorSaveFailed: "无法保存提供方设置。",
    settingsProviderErrorKeychainUnavailable:
      "系统钥匙串加密不可用，已拒绝保存密钥。",
    settingsProviderErrorSecretRequired: "请先输入 API 密钥或令牌。",
    settingsPluginProvidersHeading: "插件提供的 LLM 模型提供方",
    settingsPluginProvidersEmpty:
      "暂无已激活的插件 LLM 模型提供方。请在插件设置中启用并授权插件以显示其提供方。",
    settingsPluginProvidersPendingHint: "插件提供方会在启用并授权后显示。",
    settingsPluginProviderAddButton: "添加为提供方",
    settingsPluginProviderStateLabel: "状态",
    settingsPluginProviderOfflineBadge: "离线",
    settingsProviderPluginConsentHint:
      "请先在 设置 → 插件 中启用插件并批准其权限，然后再使用其 LLM 模型提供方。",
    settingsProviderPresetLabel: "提供商预设",
    settingsProviderPresetCustom: "自定义（手动填写）",
    settingsProviderPresetCategoryPopular: "热门",
    settingsProviderPresetCategoryGateway: "网关与云端 API",
    settingsProviderPresetCategoryChina: "中国区服务",
    settingsProviderPresetCategoryLocal: "本地与内网运行时",
    settingsProviderPresetCategoryEnterprise: "企业云平台",
    settingsProviderPresetLabelOpenai: "OpenAI",
    settingsProviderPresetLabelOpenrouter: "OpenRouter",
    settingsProviderPresetLabelOpencodeZen: "OpenCode Zen",
    settingsProviderPresetLabelSiliconflowCn: "硅基流动（中国站）",
    settingsProviderPresetLabelSiliconflowGlobal: "硅基流动（国际站）",
    settingsProviderPresetLabelDashscope: "阿里云百炼 / DashScope",
    settingsProviderPresetLabelMoonshotKimi: "月之暗面 Kimi",
    settingsProviderPresetLabelZhipuGlm: "智谱 GLM",
    settingsProviderPresetLabelDeepseek: "DeepSeek",
    settingsProviderPresetLabelGroq: "Groq",
    settingsProviderPresetLabelMistral: "Mistral AI",
    settingsProviderPresetLabelXai: "xAI",
    settingsProviderPresetLabelTogetherAi: "Together AI",
    settingsProviderPresetLabelFireworksAi: "Fireworks AI",
    settingsProviderPresetLabelCerebras: "Cerebras",
    settingsProviderPresetLabelNvidiaNim: "NVIDIA NIM",
    settingsProviderPresetLabelOllamaCloud: "Ollama Cloud",
    settingsProviderPresetLabelLocalOllama: "本地 Ollama",
    settingsProviderPresetLabelLmStudio: "LM Studio",
    settingsProviderPresetLabelVllmIntranet: "vLLM（内网）",
    settingsProviderPresetLabelAwsBedrock: "AWS Bedrock（OpenAI 兼容）",
    settingsProviderPresetLabelGoogleVertex: "Google Vertex AI（OpenAI 兼容）",
    settingsProviderPresetLabelAzureAiFoundry:
      "Azure AI Foundry / Azure OpenAI v1",
    settingsProviderPresetHintApiKey:
      "请在下方输入 API 密钥以保存到系统钥匙串；若账户模型不同，请调整模型 ID。",
    settingsProviderPresetHintOpenrouter:
      "请使用“提供商/模型”格式的模型 ID（例如 openai/gpt-4o-mini），并在下方保存 OpenRouter API 密钥。",
    settingsProviderPresetHintLocalNoKey:
      "无需凭据引用。请先启动本地 OpenAI 兼容服务，并保持接口地址位于本机或内网。",
    settingsProviderPresetHintBedrockRegion:
      "请将 us-east-1 替换为你的 Bedrock 区域，并在下方保存 Bedrock API 密钥或兼容 SigV4 的网关令牌。",
    settingsProviderPresetHintVertexProject:
      "请将 YOUR_PROJECT 与位置替换为你的 Google Cloud 项目和区域，在下方保存短期有效的 Google OAuth 访问令牌，并在过期后重新输入。",
    settingsProviderPresetHintAzureResource:
      "请将 YOUR_RESOURCE 替换为你的 Azure 资源名，在下方保存 Azure API 密钥，并使用部署名/模型名。",
    settingsAppearanceSection: "外观与字体",
    settingsNavGraph: "图谱与画布",
    settingsGraphSection: "图谱与画布",
    settingsGraphIntro:
      "配置全局图谱配色、节点尺寸、力导向物理参数、背景装饰、画布默认设置与 Ink 画笔。修改会实时应用到已打开的图谱场景并保存到用户配置。",
    settingsGraphResetAll: "重置图谱与画布默认值",
    settingsGraphResetGraph: "重置图谱",
    settingsGraphResetCanvas: "重置画布与 Ink",
    settingsGraphPreviewLabel: "实时样式预览",
    settingsGraphPreviewSummary:
      "{preset} 预设 · {pattern} 背景 · LOD 起点 {lodLow}×",
    settingsGraphColorHint:
      "请使用 token:<role>、#rrggbb、rgb() 或 rgba()；任意 CSS 将被拒绝。",
    settingsGraphColorInvalid:
      "颜色无效，请使用 token:<role>、#hex、rgb() 或 rgba()。",
    settingsGraphValueRange: "允许范围：{min} 至 {max}",
    settingsGraphValueInvalid: "请输入 {min} 至 {max} 之间的数字。",
    settingsGraphNodeHeading: "节点样式与尺寸",
    settingsGraphEdgeHeading: "连线、TMS 与标签",
    settingsGraphClusterHeading: "分组包络",
    settingsGraphPhysicsHeading: "图谱物理参数",
    settingsGraphBackgroundHeading: "背景与动效",
    settingsGraphCanvasHeading: "画布与 Ink",
    settingsGraphPresetLabel: "物理预设",
    settingsGraphPresetBalanced: "均衡",
    settingsGraphPresetCompact: "紧凑",
    settingsGraphPresetSpacious: "舒展",
    settingsGraphPresetCalm: "平稳",
    settingsGraphPresetCustom: "自定义",
    settingsGraphColorNodeDocument: "文档节点 (L0)",
    settingsGraphColorNodeEvidence: "证据节点",
    settingsGraphColorNodeEntity: "实体节点 (L1)",
    settingsGraphColorNodeTag: "标签节点",
    settingsGraphColorNodeSelection: "选中节点填充",
    settingsGraphColorNodeHighlight: "高亮 / 激活描边",
    settingsGraphColorEdgeDocLink: "文档链接连线",
    settingsGraphColorEdgeCitation: "引用连线",
    settingsGraphColorEdgeAssertion: "断言连线",
    settingsGraphColorEdgeIdentityLink: "身份链接连线",
    settingsGraphColorEdgeTag: "标签连线",
    settingsGraphColorEdgeValid: "有效 TMS 连线",
    settingsGraphColorEdgeNeedsReview: "待复核 TMS 连线",
    settingsGraphColorEdgeInvalidated: "已失效 TMS 连线",
    settingsGraphColorEdgeHighlight: "高亮连线",
    settingsGraphColorClusterFolder: "文件夹分组包络",
    settingsGraphColorClusterFileGroup: "虚拟分组包络",
    settingsGraphColorClusterDefault: "中性分组填充",
    settingsGraphColorLabelDefault: "节点标签",
    settingsGraphColorLabelMuted: "弱化标签",
    settingsGraphColorLabelCluster: "分组标签",
    settingsGraphColorLabelEdge: "连线谓词标签",
    settingsGraphNodeL0Size: "L0 节点尺寸",
    settingsGraphNodeL1Size: "L1 节点尺寸",
    settingsGraphNodeMinSize: "节点最小尺寸",
    settingsGraphNodeMaxSize: "节点最大尺寸",
    settingsGraphNodeDegreeScale: "度数增长系数",
    settingsGraphNodeOpacity: "节点不透明度",
    settingsGraphNodeTintFillOpacity: "着色填充不透明度",
    settingsGraphNodeNeutralFillOpacity: "中性填充不透明度",
    settingsGraphNodeStrokeWidth: "节点描边宽度",
    settingsGraphNodeActiveStrokeWidth: "激活描边宽度",
    settingsGraphEdgeWidth: "连线宽度",
    settingsGraphEdgeHighlightedWidth: "高亮连线宽度",
    settingsGraphEdgeNeedsReviewWidth: "待复核连线宽度",
    settingsGraphEdgeOpacity: "连线不透明度",
    settingsGraphEdgeHighlightedOpacity: "高亮连线不透明度",
    settingsGraphEdgeDimmedOpacity: "弱化连线不透明度",
    settingsGraphEdgeInvalidatedOpacity: "失效连线不透明度",
    settingsGraphEdgeDashDocLink: "文档链接虚线",
    settingsGraphEdgeDashCitation: "引用虚线",
    settingsGraphEdgeDashAssertion: "断言虚线",
    settingsGraphEdgeDashIdentityLink: "身份链接虚线",
    settingsGraphEdgeDashTag: "标签连线虚线",
    settingsGraphEdgeDashNeedsReview: "待复核虚线",
    settingsGraphEdgeDashInvalidated: "失效虚线",
    settingsGraphDashSolid: "实线",
    settingsGraphDashShortDash: "短虚线",
    settingsGraphDashDashed: "虚线",
    settingsGraphDashDotted: "点线",
    settingsGraphDashLongDash: "长虚线",
    settingsGraphLabelNodeSize: "节点标签字号",
    settingsGraphLabelClusterSize: "分组标签字号",
    settingsGraphLabelEdgeSize: "连线标签字号",
    settingsGraphLabelMaxChars: "标签截断长度",
    settingsGraphLodLowZoom: "低 LOD 缩放阈值",
    settingsGraphLodHighZoom: "高 LOD 缩放阈值",
    settingsGraphClusterPadding: "分组内边距",
    settingsGraphClusterCornerRadius: "分组圆角半径",
    settingsGraphClusterFillOpacity: "分组填充不透明度",
    settingsGraphClusterNeutralFillOpacity: "中性分组填充不透明度",
    settingsGraphClusterStrokeOpacity: "分组描边不透明度",
    settingsGraphClusterStrokeWidth: "分组描边宽度",
    settingsGraphPhysicsRepulsion: "排斥力",
    settingsGraphPhysicsLinkDistance: "连线距离",
    settingsGraphPhysicsLinkStrength: "连线强度",
    settingsGraphPhysicsCenterStrength: "中心引力",
    settingsGraphPhysicsCollisionRadius: "碰撞半径",
    settingsGraphPhysicsCollisionStrength: "碰撞强度",
    settingsGraphPhysicsVelocityDecay: "速度衰减",
    settingsGraphPhysicsTheta: "Barnes-Hut theta",
    settingsGraphPhysicsAlphaDecay: "温度衰减",
    settingsGraphPhysicsAlphaMin: "最小温度",
    settingsGraphPhysicsSeed: "模拟种子",
    settingsGraphPhysicsMaxNodes: "最大模拟节点数",
    settingsGraphBackgroundPattern: "背景模式",
    settingsGraphBackgroundPatternNone: "无",
    settingsGraphBackgroundPatternGrid: "仅网格",
    settingsGraphBackgroundPatternDecorative: "装饰背景",
    settingsGraphBackgroundShowGrid: "显示网格",
    settingsGraphBackgroundShowParticles: "显示粒子",
    settingsGraphBackgroundShowAstrolabe: "显示星盘叠层",
    settingsGraphBackgroundOpacity: "背景不透明度",
    settingsGraphBackgroundGridSize: "网格间距",
    settingsGraphBackgroundMajorGridEvery: "每 N 条主线",
    settingsGraphBackgroundParticleCount: "粒子数量",
    settingsGraphBackgroundParticleSize: "粒子尺寸",
    settingsGraphBackgroundAnimateParticles: "粒子动画",
    settingsGraphBackgroundPointerRepulsion: "指针排斥",
    settingsGraphBackgroundMotionPolicy: "动效策略",
    settingsGraphMotionSystem: "遵循系统减弱动效",
    settingsGraphMotionReduce: "始终减弱动效",
    settingsGraphMotionFull: "允许完整动效",
    settingsGraphCanvasGridSize: "画布网格尺寸",
    settingsGraphCanvasShowGrid: "显示画布网格",
    settingsGraphCanvasSnapToGrid: "吸附网格",
    settingsGraphCanvasDefaultNodeSize: "默认画布节点尺寸",
    settingsGraphCanvasDefaultNodeColor: "默认画布节点颜色",
    settingsGraphCanvasBackground: "画布背景",
    settingsGraphInkActiveBrush: "当前 Ink 画笔",
    settingsGraphInkBrushPen: "钢笔",
    settingsGraphInkBrushHighlighter: "荧光笔",
    settingsGraphInkBrushEraser: "橡皮擦",
    settingsGraphInkColorPen: "钢笔颜色",
    settingsGraphInkColorHighlighter: "荧光笔颜色",
    settingsGraphInkColorEraser: "橡皮擦颜色",
    settingsGraphInkSize: "{brush}尺寸",
    settingsGraphInkOpacity: "{brush}不透明度",
    settingsLocaleLabel: "界面语言",
    settingsThemeLabel: "配色主题",
    settingsPluginThemesLabel: "插件主题",
    settingsPluginThemeSourceFormat: "来自 {plugin}",
    settingsPluginThemeAppearanceLight: "浅色",
    settingsPluginThemeAppearanceDark: "深色",
    settingsPluginThemeAppearanceBoth: "浅色与深色",
    settingsPluginThemeFallbackWarning: "所选插件主题不可用，已改用内置主题。",
    settingsThemeSystem: "跟随系统",
    settingsThemeLight: "浅色纸张",
    settingsThemeDark: "深色石墨",
    settingsThemeObsidian: "曜石紫",
    settingsThemeMidnight: "午夜蓝",
    settingsThemeSepia: "暖褐纸",
    settingsThemeRose: "玫瑰石英",
    settingsThemeNord: "北欧霜蓝",
    settingsThemeTokyoNight: "东京夜色",
    settingsThemeGruvbox: "复古暖棕",
    settingsThemeCatppuccin: "摩卡卡布奇诺",
    settingsThemeSolarized: "日晒浅色",
    settingsThemeEverforest: "常青松林",
    settingsAccentSeedLabel: "Material 3 主题色种子",
    settingsAccentIndigo: "靛蓝",
    settingsAccentBlue: "晴蓝",
    settingsAccentTeal: "青碧",
    settingsAccentEmerald: "翡翠",
    settingsAccentRose: "玫瑰",
    settingsAccentAmber: "琥珀",
    settingsAccentSlate: "岩灰",
    settingsUiFontPresetLabel: "界面字体预设",
    settingsUiFontCustomLabel: "自定义界面字体栈",
    settingsUiFontSizeLabel: "界面字号",
    settingsEditorFontPresetLabel: "编辑器字体预设",
    settingsEditorFontCustomLabel: "自定义编辑器字体栈",
    settingsEditorFontSizeLabel: "编辑器字号",
    settingsEditorLineHeightLabel: "编辑器行高",
    settingsEditorWidthLabel: "阅读行宽",
    settingsEditorWidthNarrow: "窄版",
    settingsEditorWidthMedium: "适中",
    settingsEditorWidthWide: "宽版",
    settingsMonoFontPresetLabel: "等宽 / 终端字体",
    settingsMonoFontCustomLabel: "自定义等宽字体栈",
    settingsMonoFontSizeLabel: "等宽字号",
    settingsDensityLabel: "界面紧凑度",
    settingsDensityComfortable: "舒适",
    settingsDensityCompact: "紧凑",
    settingsCornerStyleLabel: "圆角风格",
    settingsCornerSharp: "直角",
    settingsCornerM3: "Material 3",
    settingsCornerPill: "胶囊圆角",
    settingsMotionSpeedLabel: "界面动画与过渡速度",
    settingsMotionSnappy: "敏捷快速",
    settingsMotionStandard: "标准",
    settingsMotionSlow: "舒缓优雅",
    settingsMotionReduced: "减弱动态效果",
    settingsEditorSection: "编辑器与文件",
    settingsDefaultViewModeLabel: "默认视图模式",
    settingsViewModeLivePreview: "实时预览",
    settingsViewModeSource: "源码模式",
    settingsViewModeReading: "阅读模式",
    settingsAutoSaveLabel: "自动保存笔记",
    settingsShowInlineTitleLabel: "显示内联笔记标题",
    settingsShowLineNumbersLabel: "显示行号",
    settingsAutoPairBracketsLabel: "自动补全括号与引号",
    settingsSpellcheckLabel: "启用拼写检查",
    settingsVimModeLabel: "Vim 键盘模态预览",
    settingsAttachmentsHeading: "Vault 附件与粘贴图片",
    settingsAttachmentStorageModeLabel: "附件存储位置",
    settingsAttachmentModeRelativeAssets: "笔记同级 ./assets/ 子目录（推荐）",
    settingsAttachmentModeSameFolder: "与当前笔记同目录 (./)",
    settingsAttachmentModeVaultAssets: "Vault 托管 assets/ 目录",
    settingsCompressOversizedImagesLabel: "将超大粘贴图片压缩为 WebP",
    settingsCompressOversizedImagesHint:
      "在保存前将大于 512 KiB 的 PNG/JPEG/BMP 剪贴板位图本地转换为 WebP。",
    settingsFindUnusedAttachmentsButton: "查找未使用的附件",
    settingsFindUnusedAttachmentsScanning: "正在扫描附件...",
    settingsUnusedAttachmentsEmpty: "所有已扫描的附件均已被 Vault 笔记引用。",
    settingsUnusedAttachmentsSummaryFormat:
      "共 {scanned} 个附件，其中 {unused} 个未引用（可回收 {bytes}）",
    settingsUnusedAttachmentsReadOnlyNotice:
      "仅执行无损只读扫描——不会修改或删除任何文件。",
    commandCmdFindUnusedAttachments: "Vault：查找未使用的附件",
    explorerUnusedAttachmentsButton: "未用附件",
    settingsHotkeysSection: "快捷键",
    settingsHotkeysDescription:
      "自定义工作台快捷键。全局或同作用域冲突会立即高亮提示。",
    settingsHotkeysResetButton: "恢复默认快捷键",
    settingsHotkeysConflictAlert: "检测到快捷键冲突",
    settingsHotkeysCommandLabel: "命令",
    settingsHotkeysWhenLabel: "作用域",
    settingsHotkeysChordLabel: "按键组合",
    settingsPrivacySection: "隐私与费用治理",
    settingsAirGapLabel: "离线 / 仅内网隔离模式",
    settingsAirGapDescription: "禁用外部云端模型提供商与远程云端 ACP 节点。",
    settingsAirGapActiveNotice:
      "离线隔离模式已开启，云端模型与外部云端 ACP 代理已被禁用。",
    settingsConfirmThresholdLabel: "高额确认阈值 (USD)",
    settingsTurnCapLabel: "单轮费用上限 (USD)",
    settingsAgentRuntimeLabel: "交互式代理运行时",
    settingsRuntimeBuiltIn: "内置本地代理",
    settingsRuntimeExternalAcp: "外部 ACP（离线隔离下仅限本地/内网）",
    settingsPluginsSection: "已安装插件与本地 .kvpkg 包",
    settingsPluginRuntimeLabel: "运行时",
    settingsPluginLicenseLabel: "许可证",
    settingsPluginDigestLabel: "SHA-256",
    settingsPluginCapabilitiesLabel: "声明权限",
    settingsPluginTogglePrefix: "切换插件状态",
    settingsPluginFaultHealthy: "故障隔离：正常",
    settingsPluginFaultDegraded: "故障隔离：降级",
    settingsPluginFaultDisabled: "故障隔离：已停用",
    settingsPluginStatusActive: "已启用",
    settingsPluginStatusDisabled: "已停用",
    settingsPluginStatusConsentRequired: "待授权",
    settingsPluginStatusEscalationPaused: "已暂停 — 权限升级",
    settingsPluginStatusError: "错误",
    settingsPluginRetryButton: "重试",
    settingsPluginReviewConsentButton: "审核权限",
    settingsPluginEmptyState:
      "暂未安装 .kvpkg 插件，可在下方导入本地 .kvpkg 包。",
    settingsPluginVaultOverrideLabel: "在当前 Vault 中启用",
    settingsPluginErrorPrefix: "启用异常",
    settingsPluginActivatedNotice: "插件已在隔离运行时中启用。",
    settingsPluginDisabledNotice: "插件已停用，运行时已立即卸载。",
    settingsPluginContributesLabel: "扩展能力",
    unsupportedFormatTitle: "暂不支持的核心文件格式",
    unsupportedFormatDescription:
      "该文件格式由可选插件提供支持，核心工作台仅内置 Markdown、纯文本与基础媒体/PDF 阅读器。",
    unsupportedFormatOpenExternallyHint:
      "安装或启用支持此格式的可选 FileViewer / CustomPanel 插件（.kvpkg），即可在工作台内安全预览。",
    unsupportedFormatPluginHintPrefix: "检测到可用插件视图",
    unsupportedFormatOpenPluginManager: "打开插件管理器",
    unsupportedFormatSourceConfined:
      "该视图插件已启用，但当前被限制访问此 SourceRef 根目录。",
    pluginViewerLoading: "正在渲染插件视图...",
    pluginViewerErrorTitle: "插件视图异常",
    pluginViewerRetryButton: "重试渲染",
    pluginViewerPanelBadge: "插件视图",
    canvasLinkedViewRefreshDirty:
      "请先保存或放弃未保存的更改，再刷新此链接画布视图。",
    canvasLinkedViewSourceUnavailable: "绑定的来源文件在此 Vault 中不可用。",
    canvasLinkedViewRefreshFailed: "无法刷新链接画布视图。",
    canvasProjectionLoading: "正在从插件投影画布视图...",
    canvasProjectionErrorTitle: "画布投影不可用",
    canvasProjectionRetryButton: "重试投影",
    pluginViewerEmptyTree: "插件未返回结构化节点。",
    agentProviderPluginBadge: "插件",
    pluginConsentDialogTitle: "审核插件权限",
    pluginConsentEscalationTitle: "权限升级已暂停",
    pluginConsentInitialBanner: "启用该插件前，请先审核以下通俗权限说明。",
    pluginConsentEscalationBanner:
      "此插件更新申请了新的权限，已自动暂停运行，等待您审核并批准。",
    pluginConsentAddedHeading: "新增权限",
    pluginConsentNewBadge: "新增",
    pluginConsentPreviousHeading: "此前已批准的权限",
    pluginConsentRequestedHeading: "请求的权限",
    pluginConsentOfflineNote: "离线保障：插件激活期间不会发起任何网络请求。",
    pluginConsentApproveButton: "批准并启用",
    pluginConsentCancelButton: "取消",
    settingsImportKvpkgHeading: "导入本地 .kvpkg",
    settingsImportKvpkgPathLabel: "本地 .kvpkg 插件文件名或路径",
    settingsImportKvpkgPathPlaceholder: "my-reader-addon.kvpkg",
    settingsImportKvpkgButton: "导入本地 .kvpkg",
    settingsImportKvpkgPickerLabel: "选择 .kvpkg 插件包",
    settingsImportKvpkgBrowseNative: "浏览 .kvpkg...",
    settingsImportKvpkgSuccess: "已将本地 .kvpkg 插件包安全注册到沙箱列表。",
    settingsHardwareSection: "硬件与诊断",
    settingsHardwareToggleLabel: "GPU 硬件加速",
    settingsHardwareToggleDescription:
      "启用 Vulkan / Wayland / GPU 光栅化以流畅渲染滚动与 PDF 画布。",
    settingsHardwareRestartHint:
      "偏好已保存。重启 Kveria Desktop 后新的 Chromium GPU 标志将生效。",
    settingsGpuCompositingLabel: "合成器",
    settingsGpuWebglLabel: "WebGL",
    settingsGpuVideoDecodeLabel: "视频解码",
    settingsGpuVulkanLabel: "Vulkan",
    settingsGpuEnabledLabel: "GPU 硬件加速",
    settingsGpuDisabledLabel: "软件回退",
    settingsDoctorButton: "运行 Vault 诊断",
    settingsDoctorHint:
      "检查 SQLite 账本完整性、KVCS 提交边界以及 K-5 UTF-8 引用偏移。",
    settingsMcpSection: "MCP 与 Agent 诊断",
    settingsMcpHint:
      "查看 Kveria 本地 MCP 服务与 /mcp 客户端连接的实时状态。错误摘要已按 K-10 脱敏，不显示源文本、提示词、凭据或主机路径。",
    settingsMcpRefreshButton: "刷新 MCP 状态",
    settingsMcpRefreshing: "正在刷新...",
    settingsMcpUnavailable: "当前宿主环境无法提供 MCP 状态。",
    settingsMcpGlobalEnabled: "全局 MCP/插件开关：已启用",
    settingsMcpGlobalDisabled: "全局 MCP/插件开关：已禁用",
    settingsMcpAirGapOn: "离线隔离：仅内网",
    settingsMcpAirGapOff: "离线隔离：关闭",
    settingsMcpLocalHeading: "本地 MCP 服务",
    settingsMcpLocalStatusRunning: "运行中",
    settingsMcpLocalStatusDisabled: "已禁用",
    settingsMcpLocalStatusError: "错误",
    settingsMcpLocalStatusUnavailable: "不可用",
    settingsMcpLocalDisabledHint:
      "当前桌面会话没有运行本地 MCP 服务。ACP 会话与 `kveria mcp serve` 会按需启动受作用域限制的服务。",
    settingsMcpTransportLabel: "传输方式",
    settingsMcpTransportNone: "无",
    settingsMcpTransportStdio: "stdio",
    settingsMcpVaultLabel: "Vault",
    settingsMcpClientIdLabel: "客户端",
    settingsMcpReadOnlyBadge: "只读",
    settingsMcpReadWriteBadge: "读写提案",
    settingsMcpCapabilitiesLabel: "允许的能力",
    settingsMcpToolsLabel: "允许的工具",
    settingsMcpNoneListed: "无",
    settingsMcpConnectionsHeading: "/mcp 客户端连接",
    settingsMcpConnectionsEmpty: "当前未连接外部 /mcp 客户端。",
    settingsMcpConnectionsTruncated: "仅显示前 {count} 个连接。",
    settingsMcpConnectionStatusConnected: "已连接",
    settingsMcpConnectionStatusDisconnected: "已断开",
    settingsMcpConnectionStatusError: "错误",
    settingsMcpConnectionTargetLabel: "目标",
    settingsMcpConnectionCapabilityLabel: "能力",
    settingsMcpConnectionAttachedLabel: "连接时间",
    settingsMcpRecentErrorsHeading: "最近错误摘要",
    settingsMcpRecentErrorsEmpty: "最近没有 MCP 错误。",
    settingsMcpErrorsTruncated: "仅显示最近 {count} 条已脱敏错误。",
    settingsMcpErrorSourceLocal: "本地 MCP",
    settingsMcpErrorSourceClient: "/mcp 客户端",
    settingsMcpGeneratedAtLabel: "更新于",
    headerToggleSidebar: "切换左侧浏览器",
    headerToggleInspector: "切换右侧文档检查器",
    headerSaveButton: "保存",
    headerSavedBadge: "已保存",
    headerUnsavedBadge: "未保存",
    headerGpuPillEnabled: "GPU: 已加速",
    headerGpuPillDisabled: "GPU: 软件模式",
    headerNewNoteButton: "新建笔记",
    headerOpenFolderButton: "打开 Vault 文件夹",
    emptyOpenLocalFolderButton: "打开本地文件夹作为 Vault",
    emptyCreateVaultButton: "创建新 Vault",
    emptyCreateVaultPlaceholder: "research-vault",
    emptyCreateVaultSubmit: "创建 Vault",
    onboardingBrowseFolderButton: "浏览 Vault 文件夹",
    onboardingSelectedFolderLabel: "已选 Vault 文件夹",
    inspectorPanelTitle: "文档检查器",
    inspectorOutlineHeading: "笔记大纲",
    inspectorOutlineEmpty: "添加 Markdown 标题 (#) 以生成大纲。",
    inspectorMediaOutlineEmpty:
      "大纲适用于 Markdown 笔记；反向链接与属性仍会描述当前视觉文档。",
    inspectorStatsHeading: "笔记统计",
    inspectorStatsWords: "词数",
    inspectorStatsChars: "字符数",
    inspectorStatsBytes: "UTF-8 字节",
    inspectorStatsLines: "行数",
    inspectorGroundHeading: "当前 K-5 可信引用",
    inspectorGroundEmpty: "暂无已落地的 K-5 证据卡。",
    inspectorVaultHeading: "当前 Vault",
    inspectorVaultSourcesCount: "源文件夹数",
    inspectorNoVault: "打开 Vault 以查看文档大纲、反向链接与属性。",
    documentInspectorTablistLabel: "文档检查器分区",
    documentInspectorTabOutline: "大纲",
    documentInspectorTabBacklinks: "反向链接",
    documentInspectorTabProperties: "属性",
    documentInspectorBacklinksHeading: "反向链接 ({count})",
    documentInspectorBacklinksEmpty: "暂无论文链接到此文档。",
    documentInspectorBacklinkOpen: "打开来源笔记",
    documentInspectorPropertiesHeading: "文档属性",
    documentInspectorPropPath: "路径",
    documentInspectorPropType: "类型",
    documentInspectorPropDocId: "文档 ID",
    documentInspectorPropSource: "来源",
    documentInspectorPropStatus: "状态",
    documentInspectorPropHeadings: "标题数",
    documentInspectorPropLinks: "出链数",
    documentInspectorPropUnavailable: "不可用",
    documentInspectorTypeNote: "Markdown 笔记",
    documentInspectorTypeMedia: "媒体",
    contextInspectorTitle: "上下文检查器",
    contextInspectorRedactToggle: "屏蔽内容",
    contextInspectorRedactedOn: "内容已屏蔽",
    contextInspectorRedactedOff: "本地显示内容",
    contextInspectorRefresh: "刷新上下文遥测",
    contextInspectorLoading: "正在加载上下文遥测...",
    contextInspectorEmpty: "此会话尚无上下文快照记录。",
    contextInspectorLayer1Title: "第一层 · 摘要",
    contextInspectorLayer1Subtitle:
      "用通俗语言展示引用笔记、预估与实际费用以及缓存节省。",
    contextInspectorLayer2Title: "第二层 · 字节与缓存审计",
    contextInspectorLayer2Subtitle:
      "展开查看 Zone 字节计量、哈希、固定提示词版本、压缩时间线与原始预览。",
    contextInspectorCitedSpansHeading: "引用的笔记片段 ({count})",
    contextInspectorCitedSpansEmpty: "未记录引用的笔记片段。",
    contextInspectorEstimatedCost: "预估费用",
    contextInspectorActualCost: "实际费用",
    contextInspectorCacheSavings: "缓存命中节省",
    contextInspectorCachedTokensFormat: "{cached} 缓存 / {input} 输入 tokens",
    contextInspectorAcpReportedUsage: "ACP 上报用量",
    contextInspectorAcpManaged: "[外部订阅 / ACP 管理]",
    contextInspectorLocalFree: "$0.00（本地 / 内网）",
    contextInspectorNoCostData: "未上报费用",
    contextInspectorNotReported: "未上报",
    contextInspectorRuntimeBuiltin: "内置 Agent",
    contextInspectorRuntimeAcp: "外部 ACP",
    contextInspectorOpenStandalone: "打开独立面板",
    contextInspectorClose: "关闭",
    contextInspectorTurnSelectorLabel: "查看轮次",
    contextInspectorTurnButtonFormat: "第 {turn} 轮",
    contextInspectorZoneMetersHeading: "分区字节计量",
    contextInspectorZone1a: "Zone 1a（协议与工具）",
    contextInspectorZone1b: "Zone 1b（策略规则）",
    contextInspectorZone2: "Zone 2（快照）",
    contextInspectorZone3: "Zone 3（对话）",
    contextInspectorZoneBytesFormat: "{used} / {budget} B",
    contextInspectorZoneUnbudgeted: "{used} B（无预算）",
    contextInspectorZone1Sha: "Zone 1 SHA-256",
    contextInspectorRevisionHeading: "提示词版本",
    contextInspectorPinnedRevision: "固定版本",
    contextInspectorActiveRevision: "当前版本",
    contextInspectorPendingRevision: "下一边界版本",
    contextInspectorRevisionNone: "无",
    contextInspectorRevisionParent: "父版本",
    contextInspectorRevisionDiffFormat:
      "+{added} / -{removed} 行（{unchanged} 行未变）",
    contextInspectorRevisionRollback: "回滚到此版本",
    contextInspectorRevisionActiveBadge: "当前",
    contextInspectorRevisionPinnedBadge: "已固定到会话",
    contextInspectorRevisionPendingBadge: "待边界生效",
    contextInspectorRevisionRulesHidden: "规则文本已被内容屏蔽。",
    contextInspectorRollbackNoticeFormat: "已回滚到 {revision}",
    contextInspectorCompactionTimelineHeading: "压缩与溢出时间线",
    contextInspectorCompactionEmpty: "暂无压缩或溢出记录。",
    contextInspectorCompactionActionNone: "无",
    contextInspectorCompactionActionCompact: "压缩",
    contextInspectorCompactionActionSpill: "溢出",
    contextInspectorCompactionActionTruncate: "截断",
    contextInspectorCompactionSummaryFormat:
      "{before} B → {after} B · 释放 {freed} B",
    contextInspectorCacheComparisonHeading: "本地估算与提供方缓存报告",
    contextInspectorEstimatedInputTokens: "预估输入 tokens",
    contextInspectorProviderCachedTokens: "提供方 cached_tokens",
    contextInspectorProviderInputTokens: "提供方输入 tokens",
    contextInspectorProviderOutputTokens: "提供方输出 tokens",
    contextInspectorCacheRatioFormat: "缓存读取比例：{percent}%",
    contextInspectorRawTextHeading: "原始提示词预览",
    contextInspectorRawTextRedacted: "开启内容屏蔽时，原始提示词预览将被隐藏。",
    contextInspectorRawTextMissing: "此轮未存储原始提示词预览。",
    contextInspectorRawTextCollapsedHint:
      "默认折叠。展开可查看跨文档提示词文本（密钥与主机路径仍会被清理）。",
    contextInspectorToolCallsHeading: "工具活动 ({count})",
    contextInspectorContextRefsHeading: "ContextRef 交接 ({count})",
    contextInspectorAcpLayer2Notice:
      "字节级 Zone 计量仅适用于内置 Agent。以下显示此 ACP 会话的真实 Vault/MCP 活动摘要。",
    contextInspectorAcpActivityHeading: "Vault/MCP 活动",
    contextInspectorAcpAdapterLabel: "适配器",
    contextInspectorAcpTouchedDocsFormat: "涉及文档：{count}",
    contextInspectorAcpToolActivityFormat: "工具调用：{count}",
    contextInspectorAcpNoByteTelemetry: "ACP 适配器不会上报字节级 Zone 遥测。",
    contextInspectorSnapshotMetadataHeading: "快照元数据",
    contextInspectorByteCountsFormat: "{bytes} B · {hash}",
    commandPaletteTitle: "命令面板",
    commandPaletteQuickOpenTitle: "快速打开 Vault 笔记",
    commandPaletteSearchLabel: "搜索命令或 Vault 笔记",
    commandPaletteSearchPlaceholder: "输入命令、设置或笔记名称...",
    commandPaletteQuickOpenPlaceholder: "按名称或路径快速搜索 Vault 笔记...",
    commandPaletteEmpty: "没有匹配的命令或笔记。",
    commandPaletteCategoryAction: "操作",
    commandPaletteCategoryNote: "笔记",
    commandPaletteCategoryTab: "视图",
    commandPaletteNewTabButton: "新标签页",
    commandPaletteQuickOpenHint:
      "Enter：当前标签页打开 · Shift+Enter：新建标签页",
    commandCmdVaultGrep: "全局检索 Vault 内容 (Grep)",
    headerVaultGrepHint: "全局检索 ({shortcut})",
    vaultGrepTitle: "Vault 全局内容检索",
    vaultGrepSearchLabel: "检索 Vault 文件内容",
    vaultGrepSearchPlaceholder: "输入关键字或安全正则表达式检索 Vault 文件...",
    vaultGrepSearchButton: "检索",
    vaultGrepSearching: "检索中...",
    vaultGrepModeLiteral: "字面匹配",
    vaultGrepModeRegex: "正则 .*",
    vaultGrepCaseSensitive: "区分大小写 Aa",
    vaultGrepEmptyPrompt: "输入字面文本或安全正则表达式以检索当前 Vault 文件。",
    vaultGrepNoMatches: "未找到匹配项。",
    vaultGrepSummaryFormat: "共 {shown} 处匹配（已检索 {files} 个文件）",
    vaultGrepTruncatedNote: "仅显示前 {shown} / {total} 处匹配",
    vaultGrepSkippedFormat:
      "已跳过 {binary} 个二进制 · {oversize} 个超过 4 MiB 文件",
    vaultGrepOpenNewTab: "新标签页",
    vaultGrepLocationLabel: "第 {line} 行，第 {col} 列 · UTF-8 字节 {byte}",
    vaultGrepMaxMatchesLabel: "上限",
    vaultGrepContextLinesLabel: "上下文",
    vaultGrepGroupByFile: "按文件分组",
    vaultGrepLoadMore: "加载更多（剩余 {remaining} 处）",
    vaultGrepLoadingMore: "正在加载更多...",
    vaultGrepFileMatchCount: "{count}",
    vaultGrepWholeWord: "全词 \\b",
    vaultGrepSourceScopeLabel: "来源",
    vaultGrepAllSources: "全部来源",
    vaultGrepIncludeGlobsLabel: "包含",
    vaultGrepIncludeGlobsPlaceholder: "如 **/*.md, docs/**",
    vaultGrepExcludeGlobsLabel: "排除",
    vaultGrepExcludeGlobsPlaceholder: "如 **/archive/**",
    vaultGrepRecentSearches: "最近",
    vaultGrepClearHistory: "清空",
    vaultGrepPinResults: "固定",
    vaultGrepPinnedTitle: "固定搜索：{query}（{count}）",
    vaultGrepUnpinResults: "取消固定",
    searchTierQuickOpen: "快速打开",
    searchTierExactText: "精确文本",
    searchTierAskVault: "提问检索",
    searchTierGroupLabel: "搜索模式",
    searchAskInsteadButton: "改为向 Vault 提问",
    qcceQueryLabel: "向 Vault 提出问题",
    qcceQueryPlaceholder: "输入问题或概念，检索带引文的证据卡片...",
    qcceQuerySubmitButton: "查询",
    qcceQuerySearching: "检索中...",
    qcceQueryResetButton: "重置",
    qcceLocalCostBadge: "$0 · 本地免费查询",
    qcceLocalCostTooltip: "纯本地执行，不消耗任何模型费用。",
    qcceL0FallbackBanner: "仅关键词匹配（语义图谱尚未提取）",
    qcceL1PartialBanner: "部分语义已提取——部分匹配笔记使用了关键词回退",
    qcceCoverageL0Tag: "L0 关键词",
    qcceCoverageL1Tag: "L1 语义图谱",
    qcceFilterToggleButton: "筛选条件",
    qcceFilterPopoverLabel: "证据查询选项",
    qcceFilterAsOfLabel: "时间点（截至）",
    qcceFilterAsOfPlaceholder: "最新（或 YYYY-MM-DD / 步序号）",
    qcceFilterAsOfHint: "留空以查询最新状态。",
    qcceFilterMaxResultsLabel: "最大结果数",
    qcceFilterApplyButton: "应用",
    qcceFilterResetButton: "恢复默认（最新 · 20 条）",
    qcceSynthesizeButton: "使用 AI 综合回答",
    qcceSynthesizeLocalEstimate: "预计约 {tokens} tokens · $0 本地",
    qcceSynthesizeCloudEstimate: "预计约 {tokens} tokens · 约 ${cost}",
    qcceSynthesizeAirGappedNote: "离线隔离 · 仅本地排队",
    qcceSynthesizeHandoffNotice:
      "已将 {count} 条可信证据卡片加入 AI 综合队列，请在 Agent 多路复用器中确认提交。",
    qcceEmptyQueryResult: "未找到与“{query}”相关的证据。",
    qcceEmptyQueryHint:
      "请尝试减少关键词、清除时间点筛选，或切换到精确文本搜索。",
    qcceMetaSummaryFormat: "{count} 条证据卡片 · 时间点 #{seq}",
    l1ExtractDialogTitle: "确认 L1 语义抽取",
    l1ExtractDialogDescription:
      "在您确认前不会调用任何模型。代码与表格文件仍仅建立 L0 索引，默认不参与抽取。",
    l1ExtractScopeLabel: "范围",
    l1ExtractEligibleCountLabel: "可抽取文档",
    l1ExtractExcludedCountLabel: "已排除文档",
    l1ExtractExcludedHeading: "不参与 L1 抽取的文档",
    l1ExtractExcludedEmpty: "当前范围内没有被排除的文档。",
    l1ExtractExcludedReasonCode: "代码文件（仅 L0 索引）",
    l1ExtractExcludedReasonSpreadsheet: "表格文件（仅 L0 索引）",
    l1ExtractExcludedReasonOther: "按策略排除（仅 L0 索引）",
    l1ExtractEstimateLabel: "预估费用",
    l1ExtractProviderLabel: "模型提供方",
    l1ExtractCostLocalNote: "本地/内网免费模型——预计费用 $0。",
    l1ExtractCostPaidNote: "计费模型——仅在您确认后才会产生费用。",
    l1ExtractAutoToggleLabel: "自动抽取新文件",
    l1ExtractAutoToggleDescription:
      "仅对本地/内网免费模型可用。文件放入时绝不会自动启动付费云端抽取。",
    l1ExtractAutoDisabledPaidNote:
      "当前模型属于付费或云端模型，已禁用自动抽取。",
    l1ExtractCancelButton: "取消",
    l1ExtractConfirmButton: "开始抽取",
    l1ExtractConfirmCountFormat: "抽取 {count} 篇文档",
    l1ExtractRunningLabel: "抽取中...",
    l1ExtractEmptyPlanNote: "当前范围内没有待抽取的可抽取文档。",
    l1ExtractNoProviderNote: "尚未配置 LLM 提供方，请先配置后再运行付费抽取。",
    l1ExtractAirGapBlocked:
      "离线隔离模式已开启，云端提供方“{provider}”已被阻止。请选择本地或内网提供方后再运行 L1 抽取。",
    l1ExtractScopeVaultLabel: "整个 Vault",
    l1ExtractScopeQueryHitsLabel: "{count} 篇命中查询的文档",
    l1ExtractPromptTitleFormat: "有 {count} 篇命中文档尚未完成 L1 抽取",
    l1ExtractPromptBody:
      "可立即使用 L0 原文片段以 $0 回答，或先抽取这些命中文档。",
    l1ExtractPromptAnswerNowButton: "立即基于 L0 原文片段回答（$0）",
    l1ExtractPromptExtractButton: "抽取 {count} 篇命中文档（预计 {estimate}）",
    l1ExtractPromptEstimatingLabel: "正在估算...",
    l1ExtractPromptDismissLabel: "忽略",
    l1ExtractResultNoticeFormat:
      "L1 抽取完成：已处理 {processed} 篇，失败 {failed} 篇。",
    l1ExtractErrorNoticeFormat: "L1 抽取失败：{message}",
    l1ExtractLocalFreeBadge: "$0（本地 / 内网）",
    l1ExtractPaidBadgeFormat: "约 ${min}–${max}",
    l1ExtractRetryButton: "重试",
    l1ExtractContextAction: "抽取 L1 语义...",
    commandCmdQcceSearch: "搜索：向 Vault 提问（证据检索）",
    agentsSynthesisQueueTitle: "待确认的证据综合提示词",
    agentsSynthesisQueueSubtitle: "请在调用模型前检查以下可信证据上下文。",
    agentsSynthesisQueueManualNote:
      "尚未自动调用任何模型——发送前需要您的明确确认。",
    agentsSynthesisQueueDismiss: "清除上下文",
    emptyOpenFolderPlaceholder: "/path/to/local/notes-folder",
    emptyOpenFolderSubmit: "打开文件夹",
    emptyOpenManifestPlaceholder: "/path/to/my-vault.vault.jsonc",
    emptyOpenManifestSubmit: "打开 Vault",
    settingsOptionCustom: "自定义",
    settingsStateOn: "已开启",
    settingsStateOff: "已关闭",
    settingsGpuStateEnabled: "已启用",
    settingsGpuStateDisabled: "已禁用",
    settingsGpuStateUnavailable: "不可用",
    editorReadingModeBadge: "阅读视图",
    commandCmdSwitchNotes: "切换到知识视图",
    commandCmdSwitchReader: "切换到多模态阅读器",
    readerCompanionNoteExported: "伴随笔记已导出至 {path}",
    readerCompanionNoteExportFailed: "无法导出伴随笔记。",
    readerAnnotationSaveFailed: "无法保存可移植视觉标注。",
    readerAnchorLinkCopied: "已复制定位链接到剪贴板。",
    readerAnchorJumpFailed: "无法跳转到视觉定位锚点。",
    readerVisualDocumentLoadFailed: "无法加载视觉文档。",
    readerPdfDocumentLoadFailed: "无法渲染此 PDF 文档。",
    readerEbookUnsupported: "不支持此电子书格式。",
    readerEbookEncrypted: "此电子书已加密或受 DRM 保护，无法打开。",
    readerEbookCorrupt: "此电子书文件已损坏或格式异常。",
    readerEbookOversized: "此电子书过大，无法在阅读器中打开。",
    readerEbookLimitExceeded: "此电子书超出阅读器安全限制，无法打开。",
    readerEbookEmpty: "此电子书中未找到可阅读的内容。",
    readerEbookParseFailed: "无法解析此电子书文档。",
    commandCmdSwitchEvidence: "切换到 QCCE 证据链",
    commandCmdSwitchAgents: "切换到 Agent 终端监控",
    commandCmdNewNote: "新建笔记",
    commandCmdSaveNote: "保存当前笔记",
    commandCmdOpenFolderVault: "打开本地文件夹作为 Vault",
    commandCmdToggleTheme: "切换配色主题",
    commandCmdToggleSidebar: "切换 Vault 浏览器侧边栏",
    commandCmdToggleInspector: "切换右侧文档检查器侧边栏",
    commandCmdOpenContextInspector: "打开上下文检查器面板",
    commandCmdToggleVim: "切换 Vim 文本预览模式",
    commandCmdToggleLivePreview: "切换 Markdown 实时预览",
    commandCmdToggleTerminal: "切换 Agent PTY 面板",
    commandCmdToggleReaderFullscreen: "切换全屏阅读",
    commandCmdOpenSettings: "打开工作台设置与插件",
    agentsTabTitle: "Agent 多路复用器与治理策略",
    agentsTabBody:
      "在强制执行单轮费用上限和离线隔离边界的前提下协同管理隔离的代理终端。",
    agentsRuntimeLabel: "当前运行时",
    agentsAirGapStatusOn: "离线隔离：已阻断外部云端连接",
    agentsAirGapStatusOff: "标准策略：已启用确认阈值保护",
    vimCommandInputLabel: "Vim 预览命令输入",
    wmSplitRight: "向右分屏",
    wmSplitDown: "向下分屏",
    wmPopOutFloating: "弹出浮动窗口",
    wmSendToScratchpad: "收入暂存区",
    wmZoomPane: "最大化面板",
    wmRestorePane: "还原面板",
    wmUndoLayout: "撤销布局",
    wmRedoLayout: "重做布局",
    wmCloseSplit: "关闭分屏",
    wmCloseTab: "关闭标签页",
    wmDockBack: "停靠回工作台",
    wmScratchpadButton: "暂存工作区",
    wmScratchpadTitle: "暂存特殊工作区 (Scratchpad)",
    wmScratchpadEmpty: "暂无暂存面板，可将任意面板标签页收入此处以便随时唤出。",
    wmScratchpadRecall: "唤回工作台",
    wmDockZoneCenter: "中心：新建标签",
    wmDockZoneLeft: "左侧分屏",
    wmDockZoneRight: "右侧分屏",
    wmDockZoneTop: "顶部分屏",
    wmDockZoneBottom: "底部分屏",
    wmResizeLeftSidebar: "调整左侧浏览器宽度",
    wmResizeRightInspector: "调整右侧文档检查器宽度",
    wmResizeSplitDivider: "调整分屏面板分隔条",
    wmFloatingClose: "关闭浮动窗口",
    wmFloatingWindowBadge: "浮动面板",
    wmPaneTabsLabel: "面板标签页",
    wmPaneActionsLabel: "面板布局操作",
    settingsWorkspaceWmHeading: "窗口管理与分屏合成器",
    settingsWmModKeyLabel: "工作区手势修饰键 (Mod)",
    settingsWmModKeyAlt: "Alt (Option)",
    settingsWmModKeyMeta: "Super / Meta (Cmd)",
    settingsWmDragToDockLabel: "启用拖拽分屏停靠区",
    settingsWmGestureHint:
      "按住 Mod + 左键拖拽面板可移动停靠，Mod + 右键拖拽可双向缩放分屏，Mod + Shift + S 切换暂存工作区。",
    errorCodeSourceNotFound:
      "未在原位置找到该源文件夹，请点击“定位已移动文件夹”重新关联。",
    errorCodeSourceReadOnly: "此文件夹以只读方式挂载，无法进行修改或删除。",
    errorCodeVaultNotFound:
      "无法打开所选 Vault 清单，请确认 Vault 目录仍然存在。",
    errorCodePluginBundleInvalid:
      "所选文件不是有效的 .kvpkg 插件包。请选择不含路径穿越片段的合法 .kvpkg 文件。",
    errorCodeCapabilityDenied: "当前操作已被沙箱权限策略拦截。",
    errorCodeRateLimited: "请求触发速率限制，请稍候后再试。",
    errorCodeOffline:
      "网络不可用或已被离线隔离模式阻断，本地 Vault 功能仍可正常使用。",
    errorCodeSaveConflict:
      "该笔记已在磁盘上被其他进程修改或移除，请先重新加载或核对差异后再保存。",
    errorFallbackGeneric: "无法完成该操作，请检查 Vault 源文件后重试。",
    profileAvatarButtonLabel: "个人头像与外观",
    profileAvatarSectionLabel: "个人资料头像",
    profileAvatarInitialsLabel: "缩写字符",
    profileAvatarAccentLabel: "头像强调色",
    emojiPickerSearchLabel: "离线搜索表情",
    emojiPickerSearchPlaceholder: "按名称搜索表情（如 rocket、book）...",
    emojiPickerQuickPicksLabel: "常用精选",
    emojiPickerEmpty: "没有匹配的表情。",
    emojiPickerUploadImage: "上传 PNG / JPEG / WEBP / GIF",
    emojiPickerCompressingLabel: "正在优化图片...",
    emojiPickerInvalidImageError:
      "请选择 10 MB 以内的 PNG、JPEG、WEBP，或 180 KB 以内的 GIF 图片（已禁用 SVG）。",
    emojiPickerReset: "恢复默认",
    emojiPickerCategoryTabsLabel: "表情分类",
    emojiPickerCategoryAll: "全部",
    emojiPickerCategorySmileys: "笑脸",
    emojiPickerCategoryPeople: "人物",
    emojiPickerCategoryAnimals: "自然",
    emojiPickerCategoryFood: "饮食",
    emojiPickerCategoryTravel: "旅行",
    emojiPickerCategoryActivities: "活动",
    emojiPickerCategoryObjects: "物品",
    emojiPickerCategorySymbols: "符号",
    emojiPickerCategoryFlags: "旗帜",
    emojiPickerGridLabel: "全部表情列表",
    emojiPickerCountFormat: "{count} 个表情",
    colorPaletteNativeLabel: "自定义取色器",
    colorPaletteHexLabel: "十六进制色值",
    colorPaletteHexInvalid: "请输入有效的十六进制颜色，例如 #6366f1。",
    explorerModeTabsLabel: "Vault 浏览器视图",
    explorerModeTree: "目录树",
    explorerModeClusters: "虚拟分组",
    explorerModeGraph: "知识图谱",
    explorerCustomizeItem: "自定义",
    explorerCustomizeTitle: "自定义图标与颜色",
    explorerAccentTagLabel: "强调色标签",
    explorerAccentDefault: "默认",
    explorerAssignGroups: "分组",
    explorerAssignGroupsTitle: "分配到虚拟分组",
    explorerNoGroupsYet: "暂无虚拟分组，请在“虚拟分组”视图中创建。",
    clustersNewGroupButton: "+ 新建分组",
    clustersGroupNameLabel: "分组名称",
    clustersGroupNamePlaceholder: "精读专题",
    clustersGroupEmojiLabel: "分组表情",
    clustersGroupColorLabel: "分组配色",
    clustersGroupCreateSubmit: "创建分组",
    clustersDeleteGroup: "删除分组",
    clustersUnassignItem: "移出分组",
    clustersUngroupedHeading: "未分组项目",
    clustersAssignToGroupLabel: "添加到分组",
    clustersEmptyGroup: "该分组下暂无文件。",
    graphRegionLabel: "2D 知识图谱",
    graphMode2d: "2D 平面",
    graphStatsFormat: "{nodes} 节点 · {edges} 关系",
    graphEmpty: "打开包含笔记或分组的 Vault 以查看 2D 知识图谱。",
    graphFilterPlaceholder: "筛选节点或 #标签...",
    graphZoomIn: "放大",
    graphZoomOut: "缩小",
    graphFitView: "适应画布",
    graphReheatLayout: "重新布局",
    graphShowOrphans: "孤立节点",
    graphShowTags: "#标签",
    graphInteractionLegend:
      "左键拖拽节点：移动并固定 · 拖拽背景：平移 · 滚轮：缩放 · 点击：打开 · 右键：菜单",
    graphClearFocus: "显示全部",
    graphFocusedNeighborsNotice: "当前聚焦一跳相邻节点",
    graphMenuLabel: "图谱节点操作菜单",
    graphMenuOpenTab: "在新标签页打开",
    graphMenuSplitRight: "向右分屏",
    graphMenuSplitDown: "向下分屏",
    graphMenuPopOut: "弹出浮动窗口",
    graphMenuCustomize: "自定义图标与颜色",
    graphMenuAddToGroup: "添加到虚拟分组",
    graphMenuFocusNeighbors: "聚焦相邻节点",
    graphMenuPinPosition: "固定节点位置",
    graphMenuUnpinPosition: "取消固定位置",
    graphLayerGroupLabel: "图谱层级",
    graphLayerL0: "L0 文档 ($0)",
    graphLayerL1: "L1 知识声明",
    graphLayerBoth: "L0 + L1",
    graphScopeGlobal: "全局",
    graphScopeLocal: "局部",
    graphDepthFormat: "{hops} 跳",
    graphShowInvalidated: "显示已失效历史",
    graphCoverageL0Only: "仅 L0 · $0",
    graphCoverageL1Partial: "L1 部分提取",
    graphCoverageL1Complete: "L1 完整提取",
    graphAsOfButton: "历史回溯",
    graphAsOfHead: "最新 HEAD",
    graphAsOfCommitLabel: "提交序号",
    graphAsOfTimestampLabel: "日期 / 时间",
    graphAsOfHorizonLabel: "视野阈值",
    graphAsOfReset: "重置为 HEAD",
    graphLegendHeading: "TMS 与层级图例",
    graphLegendValid: "L0 链接 / 有效 (IN)",
    graphLegendNeedsReview: "待复核 (NEEDS_REVIEW)",
    graphLegendInvalidated: "已失效 (OUT)",
    graphProvenanceTitle: "溯源与证据",
    graphProvenanceJump: "跳转至源文件",
    graphProvenanceClose: "关闭溯源面板",
    graphProvenanceStatusValid: "有效 (IN)",
    graphProvenanceStatusNeedsReview: "待复核",
    graphProvenanceStatusInvalidated: "已失效 (OUT)",
    graphProvenanceCommit: "提交",
    graphProvenanceSpan: "K-5 偏移",
    graphProvenanceNoQuote: "该关系暂无内联引文摘录。",
    graphMenuJumpProvenance: "跳转至溯源位置",
    editorReadingModeSwitchToReading: "阅读视图",
    editorReadingModeEmpty: "当前笔记为空。",
    editorMathRenderError: "TeX 公式降级显示",
    editorSlashHint: "输入 / 快速插入标题、加粗或列表",
    editorSlashMenuLabel: "Markdown 格式菜单",
    windowMinimize: "最小化窗口",
    windowMaximize: "最大化窗口",
    windowRestore: "还原窗口",
    windowClose: "关闭窗口",
    topbarNewTab: "新建标签页",
    ribbonLabel: "主工作区功能栏",
    ribbonFiles: "文件与分组",
    ribbonSearch: "全局检索 (Grep)",
    ribbonGraph: "2D 知识图谱",
    ribbonPalette: "命令面板",
    ribbonScratchpad: "暂存工作区",
    ribbonTerminal: "Agent PTY 面板",
    ribbonSettings: "设置与插件",
    explorerVaultSwitcherLabel: "切换或打开 Vault",
    vaultRestoreMissingNotice:
      "无法找到上次打开的 Vault 清单。它可能已被移动或删除。请重新打开 Vault 清单以恢复工作区。",
    vaultRestoreInvalidNotice:
      "上次打开的 Vault 清单已损坏或未通过校验。请重新打开有效的 Vault 清单以恢复工作区。",
    vaultRestoreUnreadableNotice:
      "无法读取上次打开的 Vault 清单。请检查其访问权限，或重新打开清单以恢复工作区。",
    vaultRestoreMismatchNotice:
      "已保存的 Vault 清单与上次打开的 Vault 不匹配。请重新打开 Vault 清单以恢复工作区。",
    vaultRestoreDismissButton: "关闭提示",
    workbenchRecentVaultsTitle: "最近打开的 Vault",
    workbenchOpenRecentVaultLabel: "打开最近的 Vault：{vaultId}",
    explorerDropOverlayTitle: "拖放文件或文件夹以关联到 Vault",
    dropOverlayTitle: "将文件或文件夹拖放到当前 Vault",
    dropOverlayHint:
      "文件会复制到可写的 Vault 文件夹中；文件夹将就地附加为 Vault 源。",
    dropImportSuccessFiles: "已导入 {count} 个文件到 Vault。",
    dropImportSuccessFolders: "已将 {count} 个文件夹附加为 Vault 源。",
    dropImportSuccessMixed:
      "已导入 {files} 个文件，并附加 {folders} 个文件夹。",
    dropImportErrorNoVault: "请先打开或创建 Vault，再拖放文件。",
    dropImportErrorReadOnly: "当前 Vault 没有可写入的文件夹来接收导入的文件。",
    dropImportErrorTooLarge: "一个或多个拖放文件超过了导入大小限制。",
    dropImportErrorInvalid: "一个或多个拖放项目的路径无效或不安全。",
    dropImportErrorUnsupported:
      "仅支持导入常规文件和文件夹；符号链接和特殊文件会被拒绝。",
    dropImportErrorNotFound: "一个或多个拖放项目无法找到或读取。",
    dropImportErrorFallback: "无法导入拖放的项目，请检查 Vault 源后重试。",
    dropImportStatusRegionLabel: "Vault 拖放导入状态",
    explorerLinkPathButton: "链接路径",
    statusBarLabel: "工作区状态栏",
    statusVaultReady: "Vault 就绪",
    statusVaultWarningsFormat: "{count} 项源状态提醒",
    statusBacklinksFormat: "{count} 条可信引用",
    statusWordsFormat: "{count} 词",
    statusCharsFormat: "{count} 字符",
    statusGpuOn: "GPU 已加速",
    statusGpuOff: "软件渲染",
    statusLocalMode: "本地",
    agentChatTitle: "Agent 对话",
    agentProviderLabel: "模型提供方",
    agentAirGapProviderBlocked:
      "离线隔离模式已开启，云端提供方“{provider}”已被阻止。请选择本地或内网提供方后继续。",
    agentSessionLabel: "会话",
    agentNewSessionButton: "新建会话",
    agentForkSessionButton: "分支分屏",
    agentHistoryRefreshButton: "同步历史",
    agentCancelRunButton: "取消运行",
    agentSendButton: "发送",
    agentComposerLabel: "输入问题或斜杠命令",
    agentComposerPlaceholder:
      "围绕 Vault 提问，或输入 / 呼出命令菜单（/fork、/rewind、/compact、/skills、/goal）...",
    agentComposerCostFormat: "预计 ~{tokens} tokens · {badge}",
    agentComposerAcpCostFormat: "ACP 预计 ~{tokens} tokens · {badge}",
    agentSlashMenuLabel: "Agent 斜杠命令菜单",
    agentSlashUnsupportedBadge: "仅内置 Agent",
    agentsRuntimeBuiltInGroup: "内置 Agent",
    agentsRuntimeAcpGroup: "外部 ACP Agent",
    agentEmptyTitle: "开始基于 Vault 证据的对话",
    agentEmptyHint:
      "回答将附带可点击的 K-5 证据引用，并流式渲染 Markdown 与 LaTeX 公式。输入 /fork 可并排创建分支。",
    agentUserBadge: "你",
    agentAssistantBadge: "助手",
    agentSystemBadge: "系统",
    agentStreamingBadge: "流式输出中",
    agentThinkingLabel: "思考过程（临时显示）",
    agentToolStatusRunning: "执行中",
    agentToolStatusOk: "已完成",
    agentToolStatusError: "失败",
    agentToolStatusDenied: "已拒绝",
    agentApprovalTitle: "权限请求",
    agentApprovalTrustVaultMcp: "[Vault 受控 MCP 工具]",
    agentApprovalTrustExternalHost: "[外部 Agent 主机访问]",
    agentApprovalApproveOnce: "允许本次",
    agentApprovalAllowSession: "本会话始终允许",
    agentApprovalDeny: "拒绝",
    agentApprovalResolvedPrefix: "已处理",
    agentCanvasContextLabel: "画布上下文",
    agentCanvasContextClear: "移除画布上下文",
    agentCanvasContextSummaryFormat: "{title}：{summary}",
    agentCanvasContextNoSelection: "未选择内容",
    agentCitationsHeading: "引用来源 ({count})",
    agentCitationJumpButton: "跳转到原文",
    agentUsageActualFormat: "实际消耗: {tokens} tokens · ${cost}",
    agentUsageActualCachedFormat:
      "实际消耗: {tokens} tokens · ${cost} · cached_tokens: {cached}",
    agentContextBadgeLabel: "上下文",
    agentContextBadgeTokensFormat: "{tokens} tok",
    agentContextPopoverLabel: "上下文检查器",
    agentForkedBadge: "分支会话",
    agentGoalLabel: "目标",
    agentSkillsLabel: "技能",
    agentSynthesizeWithPromptButton: "发送综合分析",
    externalReloadNotice: "已从磁盘重新加载",
    externalRelocatedNotice: "笔记已在磁盘中移动并更新路径",
    externalConflictBannerTitle: "检测到外部修改冲突",
    externalConflictBannerBody:
      "此文件在磁盘上已被外部修改，且当前存在未保存的编辑。自动保存已暂停，请先处理冲突。",
    externalConflictActionDiff: "查看差异",
    externalConflictActionReload: "从磁盘重新加载",
    externalConflictActionOverwrite: "覆盖磁盘文件",
    externalConflictActionSaveCopy: "另存为副本",
    externalConflictDiffRegionLabel: "本地与磁盘内容逐行对比",
    externalConflictDiffLocalLabel: "本地缓冲区",
    externalConflictDiffDiskLabel: "磁盘版本",
    externalConflictDiffUnavailable: "暂时无法读取磁盘内容进行对比。",
    externalConflictDiffIdentical: "本地缓冲区与磁盘文件内容一致。",
    externalConflictDiffTruncatedNotice:
      "仅显示前 {shown} 行差异（共 {total} 行）。",
    externalConflictReloadedNotice: "已重新加载最新磁盘版本",
    externalConflictSavedCopyNotice: "已保存冲突副本",
    externalDeletedBannerTitle: "磁盘上的文件已被移除",
    externalDeletedBannerBody:
      "此笔记在磁盘上已不存在。当前内存中的内容已安全保留，自动保存已暂停。",
    externalDeletedSaveBackButton: "重新保存到磁盘",
    externalDeletedCloseButton: "关闭标签页",
    externalDeletedRestoredNotice: "已将笔记重新保存到磁盘",
  },
};

const PROVIDER_PRESET_LABEL_KEYS: Readonly<
  Record<LlmProviderPresetId, keyof WorkbenchTranslationCatalog>
> = {
  openai: "settingsProviderPresetLabelOpenai",
  openrouter: "settingsProviderPresetLabelOpenrouter",
  "opencode-zen": "settingsProviderPresetLabelOpencodeZen",
  "siliconflow-cn": "settingsProviderPresetLabelSiliconflowCn",
  "siliconflow-global": "settingsProviderPresetLabelSiliconflowGlobal",
  dashscope: "settingsProviderPresetLabelDashscope",
  "moonshot-kimi": "settingsProviderPresetLabelMoonshotKimi",
  "zhipu-glm": "settingsProviderPresetLabelZhipuGlm",
  deepseek: "settingsProviderPresetLabelDeepseek",
  groq: "settingsProviderPresetLabelGroq",
  mistral: "settingsProviderPresetLabelMistral",
  xai: "settingsProviderPresetLabelXai",
  "together-ai": "settingsProviderPresetLabelTogetherAi",
  "fireworks-ai": "settingsProviderPresetLabelFireworksAi",
  cerebras: "settingsProviderPresetLabelCerebras",
  "nvidia-nim": "settingsProviderPresetLabelNvidiaNim",
  "ollama-cloud": "settingsProviderPresetLabelOllamaCloud",
  "local-ollama": "settingsProviderPresetLabelLocalOllama",
  "lm-studio": "settingsProviderPresetLabelLmStudio",
  "vllm-intranet": "settingsProviderPresetLabelVllmIntranet",
  "aws-bedrock": "settingsProviderPresetLabelAwsBedrock",
  "google-vertex": "settingsProviderPresetLabelGoogleVertex",
  "azure-ai-foundry": "settingsProviderPresetLabelAzureAiFoundry",
};

const PROVIDER_PRESET_HINT_KEYS: Readonly<
  Record<LlmProviderPresetHintKey, keyof WorkbenchTranslationCatalog>
> = {
  apiKey: "settingsProviderPresetHintApiKey",
  openrouter: "settingsProviderPresetHintOpenrouter",
  localNoKey: "settingsProviderPresetHintLocalNoKey",
  bedrockRegion: "settingsProviderPresetHintBedrockRegion",
  vertexProject: "settingsProviderPresetHintVertexProject",
  azureResource: "settingsProviderPresetHintAzureResource",
};

/**
 * Resolves the localized display label for a built-in LLM provider preset.
 *
 * @param presetId Stable provider preset identifier.
 * @param locale Active UI locale (`"en"` or `"zh-CN"`).
 * @returns Localized provider preset display label.
 */
export function getProviderPresetLabel(
  presetId: LlmProviderPresetId,
  locale: LocaleId,
): string {
  return getWorkbenchTranslations(locale)[PROVIDER_PRESET_LABEL_KEYS[presetId]];
}

/**
 * Resolves the localized hint for a built-in LLM provider preset.
 *
 * @param hintKey Stable preset hint identifier.
 * @param locale Active UI locale (`"en"` or `"zh-CN"`).
 * @returns Localized helper text describing values the user may need to edit.
 */
export function getProviderPresetHint(
  hintKey: LlmProviderPresetHintKey,
  locale: LocaleId,
): string {
  return getWorkbenchTranslations(locale)[PROVIDER_PRESET_HINT_KEYS[hintKey]];
}

/**
 * Resolves the bilingual translation catalog for Kveria workbench components.
 *
 * @param locale Active UI locale identifier (`"en"` or `"zh-CN"`).
 * @returns Localized `WorkbenchTranslationCatalog`.
 */
export function getWorkbenchTranslations(
  locale: LocaleId,
): WorkbenchTranslationCatalog {
  return WORKBENCH_I18N_DICTIONARY[locale] ?? WORKBENCH_I18N_DICTIONARY.en;
}

const CAPABILITY_PLAIN_EN: Readonly<Record<string, string>> = {
  "vault:read": "Can read files in your Vault",
  "vault:write": "Can create or edit files in your Vault",
  "llm:complete": "Can send selected context to an AI model",
  "llm:embed": "Can generate local semantic embeddings for your Vault",
  "network:outbound": "Can connect to manifest-approved network hosts",
  "process:spawn": "Can run a helper process",
  "pty:spawn": "Can run local terminal commands",
  "ui:panel": "Can render custom panels inside Kveria",
  "ui:theme": "Can contribute safe token-only appearance themes",
  "reader.archive": "Can read local CBZ/archive media files",
  "fs.read.vault": "Can read files in your Vault",
  "ocr.local": "Can run local OCR on document pages",
  "kvcs.anchor.write": "Can write grounded citation anchors",
  "mcp.stdio": "Can communicate with a local MCP helper process",
  "ingest.office": "Can import Office documents locally",
  "net.local": "Can connect to local intranet endpoints",
};

const CAPABILITY_PLAIN_ZH: Readonly<Record<string, string>> = {
  "vault:read": "可以读取您 Vault 中的文件",
  "vault:write": "可以在您的 Vault 中创建或编辑文件",
  "llm:complete": "可以将选定上下文发送至配置的 AI 模型",
  "llm:embed": "可以为 Vault 内容生成本地语义向量",
  "network:outbound": "可以连接到清单允许的外部网络主机",
  "process:spawn": "可以运行本地辅助进程",
  "pty:spawn": "可以在终端面板中运行本地命令",
  "ui:panel": "可以在工作台中渲染自定义视图面板",
  "ui:theme": "可以提供仅包含设计令牌的安全外观主题",
  "reader.archive": "可以读取本地 CBZ 压缩包与媒体文件",
  "fs.read.vault": "可以读取您 Vault 中的文件",
  "ocr.local": "可以在本地对文档页面执行 OCR 识别",
  "kvcs.anchor.write": "可以写入可信引用定位锚点",
  "mcp.stdio": "可以与本地 MCP 辅助进程通信",
  "ingest.office": "可以在本地解析导入 Office 文档",
  "net.local": "可以连接本地内网服务端点",
};

/**
 * Formats a symbolic plugin capability into calm, human-readable localized copy
 * without exposing raw bitmasks.
 *
 * @param capability Symbolic capability string (e.g. `"vault:read"`).
 * @param locale Target UI locale (`"en"` or `"zh-CN"`).
 * @param networkAllow Optional allowed hostnames/URLs for `network:outbound`.
 * @returns Plain-language capability description.
 */
export function describePluginCapabilityPlainLanguage(
  capability: string,
  locale: LocaleId,
  networkAllow?: readonly string[],
): string {
  if (capability === "network:outbound" && networkAllow !== undefined) {
    const hosts = networkAllow
      .map((host) => host.trim())
      .filter((host) => host.length > 0);
    if (hosts.length > 0) {
      return locale === "zh-CN"
        ? `可以连接到 ${hosts.join(", ")}`
        : `Can connect to ${hosts.join(", ")}`;
    }
  }
  const table = locale === "zh-CN" ? CAPABILITY_PLAIN_ZH : CAPABILITY_PLAIN_EN;
  if (Object.hasOwn(table, capability)) {
    return table[capability]!;
  }
  return locale === "zh-CN"
    ? `可以使用插件声明的能力 (${capability})`
    : `Can use declared capability (${capability})`;
}
