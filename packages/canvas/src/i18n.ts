import type { LocaleId } from "@kveria/core";

/** Bilingual UI catalog for the hybrid Canvas Panel and Ink tools. */
export interface CanvasTranslationCatalog {
  readonly canvasPanelLabel: string;
  readonly canvasToolbarLabel: string;
  readonly canvasToolSelect: string;
  readonly canvasToolPan: string;
  readonly canvasToolPen: string;
  readonly canvasToolHighlighter: string;
  readonly canvasToolEraser: string;
  readonly canvasToolLasso: string;
  readonly canvasToolClear: string;
  readonly canvasActionAddNote: string;
  readonly canvasActionAddVaultNote: string;
  readonly canvasActionAddFile: string;
  readonly canvasActionAddImage: string;
  readonly canvasActionAddVisual: string;
  readonly canvasActionAddEvidence: string;
  readonly canvasActionAddGroup: string;
  readonly canvasActionDuplicate: string;
  readonly canvasActionDelete: string;
  readonly canvasActionZoomIn: string;
  readonly canvasActionZoomOut: string;
  readonly canvasActionFitView: string;
  readonly canvasActionUndo: string;
  readonly canvasActionRedo: string;
  readonly canvasActionSave: string;
  readonly canvasActionCopy: string;
  readonly canvasActionPaste: string;
  readonly canvasActionFront: string;
  readonly canvasActionBack: string;
  readonly canvasActionGroupSelection: string;
  /** Ask Agent about the current explicit canvas selection. */
  readonly canvasActionAskAgent: string;
  readonly canvasActionMoveInkLayer: string;
  readonly canvasActionDeleteInk: string;
  readonly canvasLayersLabel: string;
  readonly canvasLayerBackground: string;
  readonly canvasLayerDefault: string;
  readonly canvasLayerForeground: string;
  readonly canvasLayerVisible: string;
  readonly canvasLayerLocked: string;
  readonly canvasLayerOpacity: string;
  readonly canvasLayerActive: string;
  readonly canvasEdgeLabel: string;
  readonly canvasEdgeType: string;
  readonly canvasEdgeTypeDefault: string;
  readonly canvasEdgeTypeStraight: string;
  readonly canvasEdgeTypeStep: string;
  readonly canvasEdgeTypeSmoothstep: string;
  readonly canvasEdgeTypeBezier: string;
  readonly canvasZoomIndicator: string;
  readonly canvasStatsFormat: string;
  readonly canvasEmptyHint: string;
  readonly canvasLoading: string;
  readonly canvasReadOnly: string;
  readonly canvasUnknownRenderer: string;
  readonly canvasUnknownNodeType: string;
  readonly canvasNodeUnknownType: string;
  readonly canvasNodeNoteTitle: string;
  readonly canvasNodeVaultNoteTitle: string;
  readonly canvasNodeFileTitle: string;
  readonly canvasNodeImageTitle: string;
  readonly canvasNodeVisualTitle: string;
  readonly canvasNodeEvidenceTitle: string;
  readonly canvasNodeMathTitle: string;
  readonly canvasNodeMathPlaceholder: string;
  readonly canvasNodeMathError: string;
  readonly canvasNodeGroupTitle: string;
  readonly canvasNodeGeneratorTitle: string;
  readonly canvasNodeOpenReference: string;
  readonly canvasNodePathLabel: string;
  readonly canvasNodeTextPlaceholder: string;
  readonly canvasNodeTitlePlaceholder: string;
  readonly canvasNodeGroupTitlePlaceholder: string;
  readonly canvasNodeReferenceMissing: string;
  readonly canvasNodeReferenceUnsupported: string;
  readonly canvasNodeUnknownHint: string;
  readonly canvasNodeDeclarativeFormLabel: string;
  readonly canvasNodeDeclarativeTableLabel: string;
  readonly canvasNodeDeclarativeMarkdownLabel: string;
  readonly canvasNodeDeclarativeImageLabel: string;
  readonly canvasNodeDeclarativeEmpty: string;
  readonly canvasNodeImageUnavailable: string;
  readonly canvasNodeSandboxTitle: string;
  readonly canvasNodeSandboxLoading: string;
  readonly canvasNodeSandboxUnavailable: string;
  readonly canvasNodeSandboxLimit: string;
  readonly canvasNodeSandboxError: string;
  readonly canvasNodeSandboxReload: string;
  readonly canvasNodeRendererError: string;
  readonly canvasNodeRendererMissing: string;
  readonly canvasNodeExportFormatsLabel: string;
  readonly canvasInkBrushesLabel: string;
  readonly canvasInkSelectedFormat: string;
  readonly canvasInkSelectionHint: string;
  readonly canvasInkSemanticLabel: string;
  readonly canvasInkToolActive: string;
  readonly canvasInkSaved: string;
  /** Label for the pen-only palm rejection toggle button. */
  readonly canvasInkPenOnlyLabel: string;
  /** Tooltip hint describing pen-only palm rejection mode. */
  readonly canvasInkPenOnlyHint: string;
  /** Screen-reader announcement when pen-only mode is turned on. */
  readonly canvasInkPenOnlyEnabled: string;
  /** Screen-reader announcement when pen-only mode is turned off. */
  readonly canvasInkPenOnlyDisabled: string;
  /** Accessible label for the contextual inline brush toolbar. */
  readonly canvasInkBrushToolbarLabel: string;
  /** Label for the brush color swatch group. */
  readonly canvasBrushColorLabel: string;
  /** Accessible label for the custom hex color input. */
  readonly canvasBrushCustomColorLabel: string;
  /** Swatch label for the theme primary ink color. */
  readonly canvasBrushColorThemeInk: string;
  /** Swatch label for the theme accent color. */
  readonly canvasBrushColorAccent: string;
  /** Swatch label for crimson ink. */
  readonly canvasBrushColorCrimson: string;
  /** Swatch label for amber ink. */
  readonly canvasBrushColorAmber: string;
  /** Swatch label for emerald ink. */
  readonly canvasBrushColorEmerald: string;
  /** Swatch label for cobalt ink. */
  readonly canvasBrushColorCobalt: string;
  /** Swatch label for violet ink. */
  readonly canvasBrushColorViolet: string;
  /** Swatch label for yellow highlighter. */
  readonly canvasBrushColorYellow: string;
  /** Swatch label for lime highlighter. */
  readonly canvasBrushColorLime: string;
  /** Swatch label for sky highlighter. */
  readonly canvasBrushColorSky: string;
  /** Swatch label for pink highlighter. */
  readonly canvasBrushColorPink: string;
  /** Swatch label for orange highlighter. */
  readonly canvasBrushColorOrange: string;
  /** Label for the brush width preset/slider controls. */
  readonly canvasBrushWidthLabel: string;
  /** Label for the brush opacity slider control. */
  readonly canvasBrushOpacityLabel: string;
  /** Label for the stroke streamline/stabilizer slider control. */
  readonly canvasBrushStreamlineLabel: string;
  /** Label for the stroke smoothing slider control. */
  readonly canvasBrushSmoothingLabel: string;
  /** Label for the pressure thinning slider control. */
  readonly canvasBrushThinningLabel: string;
  /** Label for resetting the active brush back to defaults. */
  readonly canvasBrushResetLabel: string;
  /** Screen-reader announcement when brush settings are reset. */
  readonly canvasBrushResetAnnouncement: string;
  /** Accessible label for the eraser mode toggle group. */
  readonly canvasEraserModeLabel: string;
  /** Label for whole-stroke object eraser mode. */
  readonly canvasEraserModeObject: string;
  /** Label for segment stroke-split eraser mode. */
  readonly canvasEraserModeSplit: string;
  /** Tooltip hint for object eraser mode. */
  readonly canvasEraserModeObjectHint: string;
  /** Tooltip hint for stroke-split eraser mode. */
  readonly canvasEraserModeSplitHint: string;
  /** Toolbar label for the geometric shape drawing tool. */
  readonly canvasToolShape: string;
  /** Group label for shape kind selectors. */
  readonly canvasShapeKindLabel: string;
  /** Label for straight line shape tool. */
  readonly canvasShapeLine: string;
  /** Label for arrow shape tool. */
  readonly canvasShapeArrow: string;
  /** Label for rectangle shape tool. */
  readonly canvasShapeRectangle: string;
  /** Label for ellipse shape tool. */
  readonly canvasShapeEllipse: string;
  /** Tooltip hint explaining Shift snapping on geometric shapes. */
  readonly canvasShapeSnapHint: string;
  /** Label for freehand hold-to-snap shape regularization toggle. */
  readonly canvasShapeAutoSnapLabel: string;
  /** Tooltip hint for freehand hold-to-snap shape regularization. */
  readonly canvasShapeAutoSnapHint: string;
  /** Label for the stylus hardware settings toggle button. */
  readonly canvasStylusSettingsLabel: string;
  /** Tooltip hint for stylus pressure curve and barrel button settings. */
  readonly canvasStylusSettingsHint: string;
  /** Label for the pressure curve preset group. */
  readonly canvasPressureCurveLabel: string;
  /** Soft pressure curve preset label. */
  readonly canvasPressurePresetSoft: string;
  /** Linear pressure curve preset label. */
  readonly canvasPressurePresetLinear: string;
  /** Firm pressure curve preset label. */
  readonly canvasPressurePresetFirm: string;
  /** Label for the pressure curve gamma slider. */
  readonly canvasPressureGammaLabel: string;
  /** Label for the stylus barrel button mapping group. */
  readonly canvasBarrelActionLabel: string;
  /** Barrel button action: temporary pan. */
  readonly canvasBarrelActionPan: string;
  /** Barrel button action: eraser. */
  readonly canvasBarrelActionEraser: string;
  /** Barrel button action: disabled. */
  readonly canvasBarrelActionNone: string;
  /** Label for the paper settings toolbar button. */
  readonly canvasPaperToggleLabel: string;
  /** Label for the paper background template selector. */
  readonly canvasPaperTemplateLabel: string;
  /** Grid paper template label. */
  readonly canvasPaperTemplateGrid: string;
  /** Dot-grid paper template label. */
  readonly canvasPaperTemplateDotGrid: string;
  /** Ruled/lined paper template label. */
  readonly canvasPaperTemplateRuled: string;
  /** Cornell notes paper template label. */
  readonly canvasPaperTemplateCornell: string;
  /** Blank paper template label. */
  readonly canvasPaperTemplateBlank: string;
  /** Label for the paper layout selector. */
  readonly canvasPaperLayoutLabel: string;
  /** Infinite canvas layout label. */
  readonly canvasPaperLayoutInfinite: string;
  /** A4 paged layout label. */
  readonly canvasPaperLayoutA4: string;
  /** Letter paged layout label. */
  readonly canvasPaperLayoutLetter: string;
  /** Add page button label. */
  readonly canvasPaperAddPageLabel: string;
  /** Formatted page count badge label. */
  readonly canvasPaperPagesFormat: string;
  /** Label for batch recolor input on selected Ink strokes. */
  readonly canvasInkRecolorLabel: string;
  /** Label for batch width slider on selected Ink strokes. */
  readonly canvasInkRestyleWidthLabel: string;
  /** Label for batch opacity slider on selected Ink strokes. */
  readonly canvasInkRestyleOpacityLabel: string;
  /** Label for rotating selected Ink strokes -15 degrees. */
  readonly canvasInkRotateCcwLabel: string;
  /** Label for rotating selected Ink strokes +15 degrees. */
  readonly canvasInkRotateCwLabel: string;
  /** Label for scaling selected Ink strokes down by 10%. */
  readonly canvasInkScaleDownLabel: string;
  /** Label for scaling selected Ink strokes up by 10%. */
  readonly canvasInkScaleUpLabel: string;
  /** Label for button that links selected Ink strokes to Vault/K-5/KVCS. */
  readonly canvasInkLinkLabel: string;
  /** Label for Ink link target kind selector. */
  readonly canvasInkLinkKindLabel: string;
  /** Label for Vault path field in Ink link popover. */
  readonly canvasInkLinkPathLabel: string;
  /** Label for KVCS node ID field in Ink link popover. */
  readonly canvasInkLinkKvcsIdLabel: string;
  /** Label for optional K-5 citation quote/span field. */
  readonly canvasInkLinkCitationLabel: string;
  /** Label for apply button in Ink link popover. */
  readonly canvasInkLinkApplyLabel: string;
  /** Label for button opening linked target of selected Ink strokes. */
  readonly canvasInkOpenLinkLabel: string;
  /** Label for PDF backdrop status chip. */
  readonly canvasPdfBackdropPagesFormat: string;
  /** Label for exporting annotated PDF with merged vector Ink. */
  readonly canvasPdfExportAnnotatedLabel: string;
  readonly canvasConflictTitle: string;
  readonly canvasConflictBody: string;
  readonly canvasConflictReload: string;
  readonly canvasConflictOverwrite: string;
  readonly canvasConflictSaveCopy: string;
  readonly canvasConflictClose: string;
  readonly canvasDeletedTitle: string;
  readonly canvasDeletedBody: string;
  readonly canvasDeletedSaveBack: string;
  readonly canvasReadOnlyBanner: string;
  readonly canvasSaveError: string;
  readonly canvasMinimapLabel: string;
  readonly canvasFocusRegionLabel: string;
  readonly canvasShortcutLegend: string;
  /** Missing graph reference node badge. */
  readonly canvasNodeStatusMissing: string;
  /** Stale graph reference node badge. */
  readonly canvasNodeStatusStale: string;
  /** Saved Canvas Graph View badge label. */
  readonly canvasSavedGraphViewBadge: string;
  /** Snapshot saved graph view mode label. */
  readonly canvasSavedGraphViewSnapshot: string;
  /** Linked saved graph view mode label. */
  readonly canvasSavedGraphViewLinked: string;
  /** Live materialization description for linked saved views. */
  readonly canvasSavedGraphViewLiveMaterialized: string;
  /** Snapshot saved view description. */
  readonly canvasSavedGraphViewSnapshotDescription: string;
  /** Linked saved view description. */
  readonly canvasSavedGraphViewLinkedDescription: string;
  /** Missing reference count format. */
  readonly canvasSavedGraphViewMissingFormat: string;
  /** Stale reference count format. */
  readonly canvasSavedGraphViewStaleFormat: string;
  /** Unsupported saved graph view metadata warning. */
  readonly canvasSavedGraphViewUnsupported: string;
  /** Refresh linked saved graph view button label. */
  readonly canvasSavedGraphViewRefresh: string;
  /** Generic linked Canvas projection banner badge. */
  readonly canvasLinkedViewBadge: string;
  /** Linked projection mode label. */
  readonly canvasLinkedViewModeLinked: string;
  /** Snapshot projection mode label. */
  readonly canvasLinkedViewModeSnapshot: string;
  /** Linked view source binding label. */
  readonly canvasLinkedViewSourceLabel: string;
  /** Linked view plugin binding label. */
  readonly canvasLinkedViewPluginLabel: string;
  /** Linked projection mode description. */
  readonly canvasLinkedViewLinkedDescription: string;
  /** Snapshot projection mode description. */
  readonly canvasLinkedViewSnapshotDescription: string;
  /** Explicit linked view refresh action. */
  readonly canvasLinkedViewRefresh: string;
  /** Explicit snapshot save action. */
  readonly canvasLinkedViewSaveSnapshot: string;
  /** Explicit linked view save action. */
  readonly canvasLinkedViewSaveLinkedView: string;
  /** Refreshing status label. */
  readonly canvasLinkedViewRefreshing: string;
  /** Unsupported linked-view metadata warning. */
  readonly canvasLinkedViewUnsupported: string;
  /** Diagnostics group label for linked views. */
  readonly canvasLinkedViewDiagnosticsLabel: string;
  /** Source tampered diagnostic. */
  readonly canvasLinkedViewDiagnosticSourceTampered: string;
  /** Missing source diagnostic. */
  readonly canvasLinkedViewDiagnosticMissingSource: string;
  /** Plugin unavailable diagnostic. */
  readonly canvasLinkedViewDiagnosticPluginUnavailable: string;
  /** Projection unavailable diagnostic. */
  readonly canvasLinkedViewDiagnosticProjectionUnavailable: string;
  /** Canvas export toolbar action. */
  readonly canvasActionExport: string;
  /** Canvas import toolbar action. */
  readonly canvasActionImport: string;
  /** Export dialog title. */
  readonly canvasExportDialogTitle: string;
  /** Export dialog description. */
  readonly canvasExportDialogDescription: string;
  /** Scope fieldset legend. */
  readonly canvasExportScopeLegend: string;
  /** Whole canvas scope option. */
  readonly canvasExportScopeCanvas: string;
  /** Selection scope option. */
  readonly canvasExportScopeSelection: string;
  /** Selection scope hint. */
  readonly canvasExportScopeSelectionHint: string;
  /** Format fieldset legend. */
  readonly canvasExportFormatLegend: string;
  /** Lossless kvcanvas format label. */
  readonly canvasExportFormatKvCanvas: string;
  /** JSON Canvas format label. */
  readonly canvasExportFormatCanvas: string;
  /** Markdown format label. */
  readonly canvasExportFormatMarkdown: string;
  /** Mermaid format label. */
  readonly canvasExportFormatMermaid: string;
  /** SVG format label. */
  readonly canvasExportFormatSvg: string;
  /** PNG format label. */
  readonly canvasExportFormatPng: string;
  /** Animated SVG format label. */
  readonly canvasExportFormatAnimatedSvg: string;
  /** WebM video format label. */
  readonly canvasExportFormatVideo: string;
  /** PDF document format label. */
  readonly canvasExportFormatPdf: string;
  /** Static HTML snapshot format label. */
  readonly canvasExportFormatHtml: string;
  /** Excalidraw diagram format label. */
  readonly canvasExportFormatExcalidraw: string;
  /** Draw.io diagram format label. */
  readonly canvasExportFormatDrawio: string;
  /** Single-frame export time label. */
  readonly canvasExportTimeLabel: string;
  /** Motion/video frame rate label. */
  readonly canvasExportFrameRateLabel: string;
  /** Motion/video duration label. */
  readonly canvasExportDurationLabel: string;
  /** Motion export defaults/limits hint. */
  readonly canvasExportMotionHint: string;
  /** Export file name label. */
  readonly canvasExportFileNameLabel: string;
  /** Export file name placeholder. */
  readonly canvasExportFileNamePlaceholder: string;
  /** Snapshot theme legend. */
  readonly canvasExportThemeLegend: string;
  /** Light snapshot theme. */
  readonly canvasExportThemeLight: string;
  /** Dark snapshot theme. */
  readonly canvasExportThemeDark: string;
  /** Snapshot background legend. */
  readonly canvasExportBackgroundLegend: string;
  /** Theme background option. */
  readonly canvasExportBackgroundTheme: string;
  /** Transparent background option. */
  readonly canvasExportBackgroundTransparent: string;
  /** PNG scale legend. */
  readonly canvasExportScaleLegend: string;
  /** 1x scale option. */
  readonly canvasExportScale1x: string;
  /** 2x scale option. */
  readonly canvasExportScale2x: string;
  /** Fidelity warnings heading. */
  readonly canvasExportWarningsTitle: string;
  /** No warnings placeholder. */
  readonly canvasExportNoWarnings: string;
  /** What will change heading. */
  readonly canvasExportWhatWillBeLost: string;
  /** Unsupported node count summary. */
  readonly canvasExportSkippedNodes: string;
  /** Lossy skipped-node count summary. */
  readonly canvasExportSkippedNodesCount: string;
  /** Export summary format. */
  readonly canvasExportSummary: string;
  /** Lossless fidelity label. */
  readonly canvasExportFidelityLossless: string;
  /** Lossy fidelity label. */
  readonly canvasExportFidelityLossy: string;
  /** Snapshot fidelity label. */
  readonly canvasExportFidelitySnapshot: string;
  /** Cancel button. */
  readonly canvasExportCancel: string;
  /** Confirm export button. */
  readonly canvasExportConfirm: string;
  /** Busy export button. */
  readonly canvasExportBusy: string;
  /** Export success message. */
  readonly canvasExportSuccess: string;
  /** Export success renamed message. */
  readonly canvasExportRenamed: string;
  /** Export error fallback. */
  readonly canvasExportErrorFallback: string;
  /** Empty canvas export error. */
  readonly canvasExportErrorEmptyCanvas: string;
  /** Empty selection export error. */
  readonly canvasExportErrorEmptySelection: string;
  /** Oversized export error. */
  readonly canvasExportErrorTooLarge: string;
  /** Raster unavailable error. */
  readonly canvasExportErrorRasterUnavailable: string;
  /** Unsupported format error. */
  readonly canvasExportErrorUnsupported: string;
  /** Export unavailable error. */
  readonly canvasExportErrorUnavailable: string;
  /** Export path confinement error. */
  readonly canvasExportErrorPath: string;
  /** Export read-only error. */
  readonly canvasExportErrorReadOnly: string;
  /** Source overwrite error. */
  readonly canvasExportErrorSourceConflict: string;
  /** Existing file collision error. */
  readonly canvasExportErrorExists: string;
  /** Invalid export payload error. */
  readonly canvasExportErrorInvalid: string;
  /** Import success message. */
  readonly canvasImportSuccess: string;
  /** Import warnings title. */
  readonly canvasImportWarningsTitle: string;
  /** Import error fallback. */
  readonly canvasImportErrorFallback: string;
  /** Empty import file error. */
  readonly canvasImportErrorEmpty: string;
  /** Oversized import file error. */
  readonly canvasImportErrorTooLarge: string;
  /** Invalid import document error. */
  readonly canvasImportErrorInvalid: string;
  /** Import unavailable error. */
  readonly canvasImportErrorUnavailable: string;
  /** Motion timeline dock accessible label. */
  readonly canvasTimelineDockLabel: string;
  /** Initialize default timeline button. */
  readonly canvasTimelineInitialize: string;
  /** Timeline initialized announcement. */
  readonly canvasTimelineInitializeAnnounce: string;
  /** Play timeline button. */
  readonly canvasTimelinePlay: string;
  /** Pause timeline button. */
  readonly canvasTimelinePause: string;
  /** Previous frame step button. */
  readonly canvasTimelineStepBack: string;
  /** Next frame step button. */
  readonly canvasTimelineStepForward: string;
  /** Timeline scrubber accessible label. */
  readonly canvasTimelineScrub: string;
  /** Timeline time/frame readout template. */
  readonly canvasTimelineTimeFormat: string;
  /** Timeline FPS input label. */
  readonly canvasTimelineFps: string;
  /** Timeline duration input label. */
  readonly canvasTimelineDuration: string;
  /** Timeline loop checkbox label. */
  readonly canvasTimelineLoop: string;
  /** Timeline playback speed label. */
  readonly canvasTimelineSpeed: string;
  /** Motion target group label. */
  readonly canvasTimelineTargetLabel: string;
  /** Target kind select label. */
  readonly canvasTimelineTargetKindLabel: string;
  /** Target element select label. */
  readonly canvasTimelineTargetIdLabel: string;
  /** Camera target toggle label. */
  readonly canvasTimelineTargetCamera: string;
  /** Node target kind label. */
  readonly canvasTimelineTargetNode: string;
  /** Edge target kind label. */
  readonly canvasTimelineTargetEdge: string;
  /** Ink stroke target kind label. */
  readonly canvasTimelineTargetStroke: string;
  /** Layer target kind label. */
  readonly canvasTimelineTargetLayer: string;
  /** Motion property select label. */
  readonly canvasTimelinePropertyLabel: string;
  /** Motion value input label. */
  readonly canvasTimelineValueLabel: string;
  /** Motion easing select label. */
  readonly canvasTimelineEasingLabel: string;
  /** Add/update keyframe button label. */
  readonly canvasTimelineKeyframeAdd: string;
  /** Keyframe added announcement template. */
  readonly canvasTimelineKeyframeAdded: string;
  /** Keyframe updated announcement template. */
  readonly canvasTimelineKeyframeUpdated: string;
  /** Keyframe deleted announcement. */
  readonly canvasTimelineKeyframeDeleted: string;
  /** Track deleted announcement. */
  readonly canvasTimelineTrackDeleted: string;
  /** Tracks list accessible label. */
  readonly canvasTimelineTracksLabel: string;
  /** Empty tracks placeholder. */
  readonly canvasTimelineNoTracks: string;
  /** Delete track button label. */
  readonly canvasTimelineDeleteTrack: string;
  /** Delete keyframe button label. */
  readonly canvasTimelineDeleteKeyframe: string;
  /** Jump to keyframe button label. */
  readonly canvasTimelineSeekKeyframe: string;
  /** Timeline settings updated announcement. */
  readonly canvasTimelineUpdated: string;
  /** Invalid FPS error. */
  readonly canvasTimelineErrorInvalidFps: string;
  /** Invalid duration error. */
  readonly canvasTimelineErrorInvalidDuration: string;
  /** Invalid motion value error. */
  readonly canvasTimelineErrorInvalidValue: string;
  /** Invalid easing error. */
  readonly canvasTimelineErrorInvalidEasing: string;
  /** Missing target error. */
  readonly canvasTimelineErrorMissingTarget: string;
  /** Missing timeline error. */
  readonly canvasTimelineErrorMissingTimeline: string;
  /** Keyframe limit error. */
  readonly canvasTimelineErrorKeyframeLimit: string;
  /** Track limit error. */
  readonly canvasTimelineErrorTrackLimit: string;
  /** Keyframe time error. */
  readonly canvasTimelineErrorKeyframeTime: string;
  /** Timeline command failure fallback. */
  readonly canvasTimelineErrorCommandFailed: string;
  /** Linear easing label. */
  readonly canvasTimelineEasingLinear: string;
  /** Ease-in easing label. */
  readonly canvasTimelineEasingEaseIn: string;
  /** Ease-out easing label. */
  readonly canvasTimelineEasingEaseOut: string;
  /** Ease-in-out easing label. */
  readonly canvasTimelineEasingEaseInOut: string;
  /** Hold easing label. */
  readonly canvasTimelineEasingHold: string;
  /** Cubic bezier easing label. */
  readonly canvasTimelineEasingCubicBezier: string;
  /** Position X property label. */
  readonly canvasMotionPropertyPositionX: string;
  /** Position Y property label. */
  readonly canvasMotionPropertyPositionY: string;
  /** Width property label. */
  readonly canvasMotionPropertyWidth: string;
  /** Height property label. */
  readonly canvasMotionPropertyHeight: string;
  /** Rotation property label. */
  readonly canvasMotionPropertyRotation: string;
  /** Scale property label. */
  readonly canvasMotionPropertyScale: string;
  /** Opacity property label. */
  readonly canvasMotionPropertyOpacity: string;
  /** Fill property label. */
  readonly canvasMotionPropertyFill: string;
  /** Stroke property label. */
  readonly canvasMotionPropertyStroke: string;
  /** Text color property label. */
  readonly canvasMotionPropertyTextColor: string;
  /** Font size property label. */
  readonly canvasMotionPropertyFontSize: string;
  /** Visible property label. */
  readonly canvasMotionPropertyVisible: string;
  /** Stroke width property label. */
  readonly canvasMotionPropertyStrokeWidth: string;
  /** Draw progress property label. */
  readonly canvasMotionPropertyDrawProgress: string;
  /** Camera X property label. */
  readonly canvasMotionPropertyPanX: string;
  /** Camera Y property label. */
  readonly canvasMotionPropertyPanY: string;
  /** Camera zoom property label. */
  readonly canvasMotionPropertyZoom: string;
  /** Add generator toolbar button. */
  readonly canvasActionAddGenerator: string;
  /** Generator inspector accessible label. */
  readonly canvasGeneratorInspectorLabel: string;
  /** Generator title display label. */
  readonly canvasGeneratorTitleLabel: string;
  /** Generator engine display label. */
  readonly canvasGeneratorEngineLabel: string;
  /** Generator mode select label. */
  readonly canvasGeneratorModeLabel: string;
  /** Live generator mode option. */
  readonly canvasGeneratorModeLive: string;
  /** Bake generator mode option. */
  readonly canvasGeneratorModeBake: string;
  /** Generator seed input label. */
  readonly canvasGeneratorSeedLabel: string;
  /** Generator program textarea label. */
  readonly canvasGeneratorProgramLabel: string;
  /** Run and bake generator button. */
  readonly canvasGeneratorBake: string;
  /** Clear generator output button. */
  readonly canvasGeneratorClear: string;
  /** Generator status accessible label. */
  readonly canvasGeneratorStatusLabel: string;
  /** Generator idle status. */
  readonly canvasGeneratorStatusIdle: string;
  /** Generator live status. */
  readonly canvasGeneratorStatusLive: string;
  /** Generator baked status. */
  readonly canvasGeneratorStatusBaked: string;
  /** Generator output cleared status. */
  readonly canvasGeneratorStatusCleared: string;
  /** Generator error status. */
  readonly canvasGeneratorStatusError: string;
  /** Generator bake success summary template. */
  readonly canvasGeneratorBakeSuccessFormat: string;
  /** Plugin generator unavailable message. */
  readonly canvasGeneratorPluginUnavailable: string;
  /** Plugin engine display label. */
  readonly canvasGeneratorEnginePluginLabel: string;
  /** Plugin generator info heading. */
  readonly canvasGeneratorPluginInfoLabel: string;
  /** Plugin id label. */
  readonly canvasGeneratorPluginIdLabel: string;
  /** Plugin node type label. */
  readonly canvasGeneratorNodeTypeLabel: string;
  /** Plugin type version label. */
  readonly canvasGeneratorTypeVersionLabel: string;
  /** Plugin config label. */
  readonly canvasGeneratorConfigLabel: string;
  /** Plugin descriptor missing/unavailable error. */
  readonly canvasGeneratorPluginNotFound: string;
  /** Plugin descriptor role mismatch error. */
  readonly canvasGeneratorPluginRoleDenied: string;
  /** Plugin invocation failure prefix. */
  readonly canvasGeneratorPluginInvokeFailed: string;
  /** Plugin schema fields heading. */
  readonly canvasGeneratorPluginFieldsLabel: string;
  /** Plugin schema empty hint. */
  readonly canvasGeneratorPluginSchemaEmpty: string;
  /** Plugin descriptor status label. */
  readonly canvasGeneratorPluginStatusLabel: string;
  /** Plugin config field validation error. */
  readonly canvasGeneratorPluginFieldInvalid: string;
  /** Plugin JSON config field parse error. */
  readonly canvasGeneratorPluginJsonInvalid: string;
  /** Generator update error fallback. */
  readonly canvasGeneratorUpdateError: string;
  /** Invalid generator seed error. */
  readonly canvasGeneratorSeedError: string;
  /** Generator output cleared announcement. */
  readonly canvasGeneratorClearSuccess: string;
  /** Generator clear error fallback. */
  readonly canvasGeneratorClearError: string;
  /** Generator bake error fallback. */
  readonly canvasGeneratorBakeError: string;
  /** Live generated node badge. */
  readonly canvasNodeGeneratedLive: string;
  /** Baked generated node badge. */
  readonly canvasNodeGeneratedBaked: string;
  /** Localized actor/control UI label. */
  readonly canvasActionAddControl: string;
  /** Localized actor/control UI label. */
  readonly canvasNodeControlTitle: string;
  /** Localized actor/control UI label. */
  readonly canvasActorInspectorLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorAddConfig: string;
  /** Localized actor/control UI label. */
  readonly canvasActorRemoveConfig: string;
  /** Localized actor/control UI label. */
  readonly canvasActorEnabledLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorTagsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorTagsPlaceholder: string;
  /** Localized actor/control UI label. */
  readonly canvasActorInitialStateLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorStateLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorStateInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorStateEmpty: string;
  /** Localized actor/control UI label. */
  readonly canvasActorWorldLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorWorldVariablesLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorWorldVariablesInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorTickRateLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorMaxActionsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorMaxEventsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorDiagnosticsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorDiagnosticsEmpty: string;
  /** Localized actor/control UI label. */
  readonly canvasActorReset: string;
  /** Localized actor/control UI label. */
  readonly canvasActorResetAnnounce: string;
  /** Localized actor/control UI label. */
  readonly canvasActorLifecycleLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorSpawnAtLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorDespawnAtLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorNone: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorDsl: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorPlugin: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorProgramLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorSeedLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginDescriptorLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginNotFound: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginRoleDenied: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginUnavailable: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginInvokeFailed: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginConfigLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginFieldsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginSchemaEmpty: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginFieldInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPluginJsonInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlAdd: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlRemove: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlApply: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlIdLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlLabelLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlKindLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlKindButton: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlKindToggle: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlStateVariableLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionTypeLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionTargetLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionTargetSelf: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionPropertyLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionValueLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionNameLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionPayloadLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionTimeMsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionFrameLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionZoomLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionDurationLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionDeltaLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActionUnsupported: string;
  /** Localized actor/control UI label. */
  readonly canvasActorNodeControlsLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlAnnounceFormat: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPanelLabel: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPanelToggle: string;
  /** Localized actor/control UI label. */
  readonly canvasActorPanelHide: string;
  /** Localized actor/control UI label. */
  readonly canvasActorControlInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorWorldInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorActorInvalid: string;
  /** Localized actor/control UI label. */
  readonly canvasActorBehaviorInvalid: string;
}

const EN_CANVAS_TRANSLATIONS: CanvasTranslationCatalog = {
  canvasPanelLabel: "Canvas",
  canvasToolbarLabel: "Canvas tools and actions",
  canvasToolSelect: "Select",
  canvasToolPan: "Pan",
  canvasToolPen: "Pen",
  canvasToolHighlighter: "Highlighter",
  canvasToolEraser: "Object Eraser",
  canvasToolLasso: "Lasso Select",
  canvasToolClear: "Clear Ink",
  canvasActionAddNote: "Add Note",
  canvasActionAddVaultNote: "Add Vault Note",
  canvasActionAddFile: "Add File",
  canvasActionAddImage: "Add Image",
  canvasActionAddVisual: "Add Visual Ref",
  canvasActionAddEvidence: "Add Evidence",
  canvasActionAddGroup: "Add Group",
  canvasActionDuplicate: "Duplicate",
  canvasActionDelete: "Delete",
  canvasActionZoomIn: "Zoom in",
  canvasActionZoomOut: "Zoom out",
  canvasActionFitView: "Fit view",
  canvasActionUndo: "Undo",
  canvasActionRedo: "Redo",
  canvasActionSave: "Save canvas",
  canvasActionCopy: "Copy",
  canvasActionPaste: "Paste",
  canvasActionFront: "Bring to front",
  canvasActionBack: "Send to back",
  canvasActionGroupSelection: "Group selected",
  canvasActionAskAgent: "Ask Agent about selection",
  canvasActionMoveInkLayer: "Move Ink to active layer",
  canvasActionDeleteInk: "Delete selected Ink",
  canvasLayersLabel: "Canvas layers",
  canvasLayerBackground: "Background",
  canvasLayerDefault: "Default",
  canvasLayerForeground: "Foreground Ink",
  canvasLayerVisible: "Visible",
  canvasLayerLocked: "Locked",
  canvasLayerOpacity: "Layer opacity",
  canvasLayerActive: "Set as active Ink layer",
  canvasEdgeLabel: "Edge label",
  canvasEdgeType: "Edge type",
  canvasEdgeTypeDefault: "Bezier",
  canvasEdgeTypeStraight: "Straight",
  canvasEdgeTypeStep: "Step",
  canvasEdgeTypeSmoothstep: "Smooth step",
  canvasEdgeTypeBezier: "Bezier",
  canvasZoomIndicator: "Zoom",
  canvasStatsFormat: "{nodes} nodes · {edges} edges · {strokes} strokes",
  canvasEmptyHint:
    "Add a node or draw with Pen (P). Pan with Space or the Pan tool.",
  canvasLoading: "Loading canvas…",
  canvasReadOnly: "Read-only canvas",
  canvasUnknownRenderer:
    "This canvas file has an unsupported schema and is read-only.",
  canvasUnknownNodeType: "Unknown node type",
  canvasNodeUnknownType: "Unknown Node",
  canvasNodeNoteTitle: "Note",
  canvasNodeVaultNoteTitle: "Vault Note",
  canvasNodeFileTitle: "File",
  canvasNodeImageTitle: "Image",
  canvasNodeVisualTitle: "Visual Reference",
  canvasNodeEvidenceTitle: "Evidence",
  canvasNodeMathTitle: "Math",
  canvasNodeMathPlaceholder: "Enter LaTeX formula (e.g. \\frac{1}{2} + x^2)…",
  canvasNodeMathError: "Formula render fallback",
  canvasNodeGroupTitle: "Group",
  canvasNodeGeneratorTitle: "Generator",
  canvasNodeOpenReference: "Open reference",
  canvasNodePathLabel: "Vault path",
  canvasNodeTextPlaceholder: "Write a note…",
  canvasNodeTitlePlaceholder: "Title",
  canvasNodeGroupTitlePlaceholder: "Group title",
  canvasNodeReferenceMissing: "No Vault reference",
  canvasNodeReferenceUnsupported: "Reference unavailable",
  canvasNodeUnknownHint: "Preserved unknown node type and fields.",
  canvasNodeDeclarativeFormLabel: "Node configuration",
  canvasNodeDeclarativeTableLabel: "Node table",
  canvasNodeDeclarativeMarkdownLabel: "Node Markdown",
  canvasNodeDeclarativeImageLabel: "Node image",
  canvasNodeDeclarativeEmpty: "No fields configured.",
  canvasNodeImageUnavailable: "Image unavailable",
  canvasNodeSandboxTitle: "Sandboxed renderer",
  canvasNodeSandboxLoading: "Loading sandboxed renderer…",
  canvasNodeSandboxUnavailable: "Sandboxed renderer unavailable in this host.",
  canvasNodeSandboxLimit: "Sandboxed renderer limit reached for this canvas.",
  canvasNodeSandboxError: "Sandboxed renderer stopped unexpectedly.",
  canvasNodeSandboxReload: "Reload renderer",
  canvasNodeRendererError: "Node renderer failed.",
  canvasNodeRendererMissing: "Trusted node renderer is not bundled.",
  canvasNodeExportFormatsLabel: "Export formats",
  canvasInkBrushesLabel: "Ink brushes",
  canvasInkSelectedFormat: "{count} Ink stroke(s) selected",
  canvasInkSelectionHint:
    "Drag selected Ink in Select mode or press Delete. Arrow keys nudge selection.",
  canvasInkSemanticLabel: "Canvas Ink strokes",
  canvasInkToolActive: "{tool} tool active",
  canvasInkSaved: "Canvas saved",
  canvasInkPenOnlyLabel: "Pen only",
  canvasInkPenOnlyHint:
    "Palm rejection: accept stylus pen input only for Ink tools",
  canvasInkPenOnlyEnabled: "Pen-only Ink mode enabled",
  canvasInkPenOnlyDisabled: "Pen-only Ink mode disabled",
  canvasInkBrushToolbarLabel: "Brush settings",
  canvasBrushColorLabel: "Color",
  canvasBrushCustomColorLabel: "Custom color",
  canvasBrushColorThemeInk: "Theme ink",
  canvasBrushColorAccent: "Accent",
  canvasBrushColorCrimson: "Crimson",
  canvasBrushColorAmber: "Amber",
  canvasBrushColorEmerald: "Emerald",
  canvasBrushColorCobalt: "Cobalt",
  canvasBrushColorViolet: "Violet",
  canvasBrushColorYellow: "Yellow",
  canvasBrushColorLime: "Lime",
  canvasBrushColorSky: "Sky",
  canvasBrushColorPink: "Pink",
  canvasBrushColorOrange: "Orange",
  canvasBrushWidthLabel: "Width",
  canvasBrushOpacityLabel: "Opacity",
  canvasBrushStreamlineLabel: "Stabilizer",
  canvasBrushSmoothingLabel: "Smoothing",
  canvasBrushThinningLabel: "Thinning",
  canvasBrushResetLabel: "Reset",
  canvasBrushResetAnnouncement: "Brush settings reset to defaults",
  canvasEraserModeLabel: "Mode",
  canvasEraserModeObject: "Object",
  canvasEraserModeSplit: "Split",
  canvasEraserModeObjectHint: "Erase entire intersected strokes",
  canvasEraserModeSplitHint: "Erase only touched segments and split strokes",
  canvasToolShape: "Shape",
  canvasShapeKindLabel: "Shape",
  canvasShapeLine: "Line",
  canvasShapeArrow: "Arrow",
  canvasShapeRectangle: "Rectangle",
  canvasShapeEllipse: "Ellipse",
  canvasShapeSnapHint:
    "Hold Shift to snap angles (45°) or lock 1:1 aspect ratio",
  canvasShapeAutoSnapLabel: "Auto-snap",
  canvasShapeAutoSnapHint:
    "Pause briefly at stroke end to snap freehand strokes to lines, rectangles, or ellipses",
  canvasStylusSettingsLabel: "Stylus",
  canvasStylusSettingsHint:
    "Configure stylus pressure curve and barrel button action",
  canvasPressureCurveLabel: "Pressure curve",
  canvasPressurePresetSoft: "Soft",
  canvasPressurePresetLinear: "Linear",
  canvasPressurePresetFirm: "Firm",
  canvasPressureGammaLabel: "Gamma",
  canvasBarrelActionLabel: "Barrel button",
  canvasBarrelActionPan: "Pan",
  canvasBarrelActionEraser: "Eraser",
  canvasBarrelActionNone: "Off",
  canvasPaperToggleLabel: "Paper",
  canvasPaperTemplateLabel: "Template",
  canvasPaperTemplateGrid: "Grid",
  canvasPaperTemplateDotGrid: "Dot grid",
  canvasPaperTemplateRuled: "Ruled",
  canvasPaperTemplateCornell: "Cornell",
  canvasPaperTemplateBlank: "Blank",
  canvasPaperLayoutLabel: "Layout",
  canvasPaperLayoutInfinite: "Infinite",
  canvasPaperLayoutA4: "A4 pages",
  canvasPaperLayoutLetter: "Letter pages",
  canvasPaperAddPageLabel: "+ Page",
  canvasPaperPagesFormat: "{count} page(s)",
  canvasInkRecolorLabel: "Recolor",
  canvasInkRestyleWidthLabel: "Width",
  canvasInkRestyleOpacityLabel: "Opacity",
  canvasInkRotateCcwLabel: "-15°",
  canvasInkRotateCwLabel: "+15°",
  canvasInkScaleDownLabel: "-10%",
  canvasInkScaleUpLabel: "+10%",
  canvasInkLinkLabel: "Link Ink",
  canvasInkLinkKindLabel: "Kind",
  canvasInkLinkPathLabel: "Vault path",
  canvasInkLinkKvcsIdLabel: "KVCS ID",
  canvasInkLinkCitationLabel: "Citation",
  canvasInkLinkApplyLabel: "Apply link",
  canvasInkOpenLinkLabel: "Open link",
  canvasPdfBackdropPagesFormat: "PDF · {count} page(s)",
  canvasPdfExportAnnotatedLabel: "Export PDF + Ink",
  canvasConflictTitle: "Canvas changed on disk",
  canvasConflictBody:
    "External edits were detected. Reload from disk or overwrite disk with your local canvas.",
  canvasConflictReload: "Reload from disk",
  canvasConflictOverwrite: "Overwrite disk",
  canvasConflictSaveCopy: "Save as copy",
  canvasConflictClose: "Dismiss",
  canvasDeletedTitle: "Canvas deleted on disk",
  canvasDeletedBody:
    "The file was removed outside Kveria. You can save it back.",
  canvasDeletedSaveBack: "Save back to disk",
  canvasReadOnlyBanner:
    "This SourceRef is read-only. Changes stay in memory and cannot be saved here.",
  canvasSaveError: "Canvas save failed",
  canvasMinimapLabel: "Canvas minimap",
  canvasFocusRegionLabel: "Canvas workspace",
  canvasShortcutLegend:
    "V Select · H Pan · P Pen · Y Highlighter · E Eraser · L Lasso · Esc Select · Space Pan · Ctrl/Cmd+Z Undo · Ctrl/Cmd+S Save",
  canvasNodeStatusMissing: "Missing reference",
  canvasNodeStatusStale: "Stale reference",
  canvasSavedGraphViewBadge: "Saved Canvas View",
  canvasSavedGraphViewSnapshot: "Snapshot",
  canvasSavedGraphViewLinked: "Linked view",
  canvasSavedGraphViewLiveMaterialized:
    "Materialized live from the active Vault Graph",
  canvasSavedGraphViewSnapshotDescription:
    "Independent snapshot copy of the saved graph subgraph.",
  canvasSavedGraphViewLinkedDescription:
    "Live-linked binding to the active Vault Graph; saved metadata and pins are preserved.",
  canvasSavedGraphViewMissingFormat: "{count} missing",
  canvasSavedGraphViewStaleFormat: "{count} stale",
  canvasSavedGraphViewUnsupported:
    "Saved graph view metadata uses an unsupported schema version and is preserved read-only.",
  canvasSavedGraphViewRefresh: "Refresh from Vault Graph",
  canvasLinkedViewBadge: "Linked Canvas View",
  canvasLinkedViewModeLinked: "Linked",
  canvasLinkedViewModeSnapshot: "Snapshot",
  canvasLinkedViewSourceLabel: "Source",
  canvasLinkedViewPluginLabel: "Plugin",
  canvasLinkedViewLinkedDescription:
    "Projected from a bound source file; refresh explicitly to update from the source and plugin.",
  canvasLinkedViewSnapshotDescription:
    "Self-contained snapshot copy independent of its source file and plugin.",
  canvasLinkedViewRefresh: "Refresh from source",
  canvasLinkedViewSaveSnapshot: "Save snapshot",
  canvasLinkedViewSaveLinkedView: "Save linked view",
  canvasLinkedViewRefreshing: "Refreshing…",
  canvasLinkedViewUnsupported:
    "Linked canvas view metadata uses an unsupported schema version and is preserved read-only.",
  canvasLinkedViewDiagnosticsLabel: "Linked view diagnostics",
  canvasLinkedViewDiagnosticSourceTampered:
    "Bound source changed since projection; refresh explicitly to re-project.",
  canvasLinkedViewDiagnosticMissingSource:
    "Bound source file is missing from its SourceRef.",
  canvasLinkedViewDiagnosticPluginUnavailable:
    "Projection plugin is disabled, revoked, or unavailable.",
  canvasLinkedViewDiagnosticProjectionUnavailable:
    "Projection viewer is unavailable for this source binding.",
  canvasActionExport: "Export",
  canvasActionImport: "Import .canvas",
  canvasExportDialogTitle: "Export Canvas",
  canvasExportDialogDescription:
    "Export locally into the active Vault with collision-safe file names.",
  canvasExportScopeLegend: "Scope",
  canvasExportScopeCanvas: "Whole canvas",
  canvasExportScopeSelection: "Selection",
  canvasExportScopeSelectionHint: "Uses selected nodes, edges and Ink strokes.",
  canvasExportFormatLegend: "Format",
  canvasExportFormatKvCanvas: ".kvcanvas (lossless)",
  canvasExportFormatCanvas: "JSON Canvas (.canvas)",
  canvasExportFormatMarkdown: "Markdown (.md)",
  canvasExportFormatMermaid: "Mermaid (.mmd)",
  canvasExportFormatSvg: "SVG snapshot (.svg)",
  canvasExportFormatPng: "PNG snapshot (.png)",
  canvasExportFormatAnimatedSvg: "Animated SVG (.svg)",
  canvasExportFormatVideo: "WebM video (.webm)",
  canvasExportFormatPdf: "PDF document (.pdf)",
  canvasExportFormatHtml: "HTML snapshot (.html)",
  canvasExportFormatExcalidraw: "Excalidraw (.excalidraw)",
  canvasExportFormatDrawio: "Draw.io diagram (.drawio)",
  canvasExportTimeLabel: "Frame time (seconds)",
  canvasExportFrameRateLabel: "Frame rate (fps)",
  canvasExportDurationLabel: "Duration (seconds)",
  canvasExportMotionHint:
    "Defaults to the canvas timeline; video is limited to 120 seconds.",
  canvasExportFileNameLabel: "File name",
  canvasExportFileNamePlaceholder: "canvas-export",
  canvasExportThemeLegend: "Theme",
  canvasExportThemeLight: "Light",
  canvasExportThemeDark: "Dark",
  canvasExportBackgroundLegend: "Background",
  canvasExportBackgroundTheme: "Theme",
  canvasExportBackgroundTransparent: "Transparent",
  canvasExportScaleLegend: "Scale",
  canvasExportScale1x: "1x",
  canvasExportScale2x: "2x",
  canvasExportWarningsTitle: "Fidelity warnings",
  canvasExportNoWarnings: "No data loss detected for this format.",
  canvasExportWhatWillBeLost: "What will change:",
  canvasExportSkippedNodes: "{count} unsupported node(s)",
  canvasExportSkippedNodesCount: "{count} skipped node(s)",
  canvasExportSummary: "{format} · {fidelity} · {bytes}",
  canvasExportFidelityLossless: "Lossless",
  canvasExportFidelityLossy: "Lossy",
  canvasExportFidelitySnapshot: "Visual snapshot",
  canvasExportCancel: "Cancel",
  canvasExportConfirm: "Export",
  canvasExportBusy: "Exporting…",
  canvasExportSuccess: "Exported to {path}",
  canvasExportRenamed: "Exported to {path} (renamed to avoid collision)",
  canvasExportErrorFallback: "Canvas export failed.",
  canvasExportErrorEmptyCanvas:
    "Canvas is empty; add a node, edge or Ink stroke before exporting.",
  canvasExportErrorEmptySelection:
    "Nothing is selected; select nodes, edges or Ink strokes before exporting a selection.",
  canvasExportErrorTooLarge:
    "Export exceeds size limits; reduce nodes, Ink, scale, frame rate or duration.",
  canvasExportErrorRasterUnavailable:
    "PNG or WebM export is unavailable in this environment.",
  canvasExportErrorUnsupported: "This export format is not supported.",
  canvasExportErrorUnavailable: "Canvas export is unavailable in this host.",
  canvasExportErrorPath: "Export path is outside the active Vault or unsafe.",
  canvasExportErrorReadOnly: "The target SourceRef is read-only.",
  canvasExportErrorSourceConflict:
    "Export target would overwrite the source canvas; choose another name.",
  canvasExportErrorExists:
    "A file with that name already exists; choose another name.",
  canvasExportErrorInvalid: "Export request was rejected as invalid.",
  canvasImportSuccess: "Imported {name}",
  canvasImportWarningsTitle: "Import warnings",
  canvasImportErrorFallback: "Canvas import failed.",
  canvasImportErrorEmpty: "The selected .canvas file is empty.",
  canvasImportErrorTooLarge: "The selected .canvas file exceeds 16 MiB.",
  canvasImportErrorInvalid:
    "The selected file is not a valid JSON Canvas document.",
  canvasImportErrorUnavailable: "Canvas import is unavailable in this host.",
  canvasTimelineDockLabel: "Motion timeline",
  canvasTimelineInitialize: "Initialize timeline",
  canvasTimelineInitializeAnnounce: "Timeline initialized",
  canvasTimelinePlay: "Play",
  canvasTimelinePause: "Pause",
  canvasTimelineStepBack: "Previous frame",
  canvasTimelineStepForward: "Next frame",
  canvasTimelineScrub: "Timeline position",
  canvasTimelineTimeFormat: "{time}s · frame {frame}",
  canvasTimelineFps: "FPS",
  canvasTimelineDuration: "Duration (ms)",
  canvasTimelineLoop: "Loop",
  canvasTimelineSpeed: "Speed",
  canvasTimelineTargetLabel: "Target",
  canvasTimelineTargetKindLabel: "Target type",
  canvasTimelineTargetIdLabel: "Target element",
  canvasTimelineTargetCamera: "Target camera",
  canvasTimelineTargetNode: "Node",
  canvasTimelineTargetEdge: "Edge",
  canvasTimelineTargetStroke: "Ink stroke",
  canvasTimelineTargetLayer: "Layer",
  canvasTimelinePropertyLabel: "Property",
  canvasTimelineValueLabel: "Value",
  canvasTimelineEasingLabel: "Easing",
  canvasTimelineKeyframeAdd: "Add keyframe",
  canvasTimelineKeyframeAdded: "Keyframe added at {time}ms",
  canvasTimelineKeyframeUpdated: "Keyframe updated at {time}ms",
  canvasTimelineKeyframeDeleted: "Keyframe deleted",
  canvasTimelineTrackDeleted: "Track deleted",
  canvasTimelineTracksLabel: "Motion tracks",
  canvasTimelineNoTracks: "No keyframes yet",
  canvasTimelineDeleteTrack: "Delete track",
  canvasTimelineDeleteKeyframe: "Delete keyframe",
  canvasTimelineSeekKeyframe: "Jump to keyframe",
  canvasTimelineUpdated: "Timeline updated",
  canvasTimelineErrorInvalidFps: "FPS must be an integer between 1 and 120.",
  canvasTimelineErrorInvalidDuration:
    "Duration must be between 1 and 3600000 ms.",
  canvasTimelineErrorInvalidValue:
    "Value is invalid for the selected property.",
  canvasTimelineErrorInvalidEasing: "Easing is invalid.",
  canvasTimelineErrorMissingTarget:
    "Select a node, edge, ink stroke or layer first.",
  canvasTimelineErrorMissingTimeline: "Initialize a timeline first.",
  canvasTimelineErrorKeyframeLimit: "Track keyframe limit reached.",
  canvasTimelineErrorTrackLimit: "Timeline track limit reached.",
  canvasTimelineErrorKeyframeTime:
    "Keyframe time must be within the timeline duration.",
  canvasTimelineErrorCommandFailed: "Timeline update failed.",
  canvasTimelineEasingLinear: "Linear",
  canvasTimelineEasingEaseIn: "Ease in",
  canvasTimelineEasingEaseOut: "Ease out",
  canvasTimelineEasingEaseInOut: "Ease in-out",
  canvasTimelineEasingHold: "Hold",
  canvasTimelineEasingCubicBezier: "Cubic Bézier",
  canvasMotionPropertyPositionX: "Position X",
  canvasMotionPropertyPositionY: "Position Y",
  canvasMotionPropertyWidth: "Width",
  canvasMotionPropertyHeight: "Height",
  canvasMotionPropertyRotation: "Rotation",
  canvasMotionPropertyScale: "Scale",
  canvasMotionPropertyOpacity: "Opacity",
  canvasMotionPropertyFill: "Fill",
  canvasMotionPropertyStroke: "Stroke",
  canvasMotionPropertyTextColor: "Text color",
  canvasMotionPropertyFontSize: "Font size",
  canvasMotionPropertyVisible: "Visible",
  canvasMotionPropertyStrokeWidth: "Stroke width",
  canvasMotionPropertyDrawProgress: "Draw progress",
  canvasMotionPropertyPanX: "Camera X",
  canvasMotionPropertyPanY: "Camera Y",
  canvasMotionPropertyZoom: "Zoom",
  canvasActionAddGenerator: "Add Generator",
  canvasGeneratorInspectorLabel: "Generator settings",
  canvasGeneratorTitleLabel: "Title",
  canvasGeneratorEngineLabel: "Engine",
  canvasGeneratorModeLabel: "Mode",
  canvasGeneratorModeLive: "Live",
  canvasGeneratorModeBake: "Bake",
  canvasGeneratorSeedLabel: "Seed",
  canvasGeneratorProgramLabel: "Program",
  canvasGeneratorBake: "Run & Bake",
  canvasGeneratorClear: "Clear Output",
  canvasGeneratorStatusLabel: "Generator status",
  canvasGeneratorStatusIdle: "No output yet",
  canvasGeneratorStatusLive: "Live output",
  canvasGeneratorStatusBaked: "Baked output",
  canvasGeneratorStatusCleared: "Output cleared",
  canvasGeneratorStatusError: "Generator error",
  canvasGeneratorBakeSuccessFormat:
    "Baked {nodes} nodes · {edges} edges · {strokes} strokes · {tracks} tracks",
  canvasGeneratorPluginUnavailable:
    "Plugin motion host is unavailable; install or enable the plugin host to run this generator.",
  canvasGeneratorEnginePluginLabel: "Plugin",
  canvasGeneratorPluginInfoLabel: "Plugin descriptor",
  canvasGeneratorPluginIdLabel: "Plugin ID",
  canvasGeneratorNodeTypeLabel: "Node type",
  canvasGeneratorTypeVersionLabel: "Type version",
  canvasGeneratorConfigLabel: "Config",
  canvasGeneratorPluginNotFound:
    "Plugin motion node descriptor was not found among active plugin contributions.",
  canvasGeneratorPluginRoleDenied:
    "Plugin motion node does not allow generator mode.",
  canvasGeneratorPluginInvokeFailed: "Plugin motion node invocation failed.",
  canvasGeneratorPluginFieldsLabel: "Plugin configuration fields",
  canvasGeneratorPluginSchemaEmpty:
    "This plugin motion node declares no configuration fields.",
  canvasGeneratorPluginStatusLabel: "Descriptor status",
  canvasGeneratorPluginFieldInvalid:
    "Configuration field value is invalid or out of range.",
  canvasGeneratorPluginJsonInvalid:
    "Configuration JSON is invalid; enter a valid JSON value.",
  canvasGeneratorUpdateError: "Generator update failed.",
  canvasGeneratorSeedError: "Seed must be a non-negative integer.",
  canvasGeneratorClearSuccess: "Generator output cleared",
  canvasGeneratorClearError: "Unable to clear generator output.",
  canvasGeneratorBakeError: "Unable to bake generator output.",
  canvasNodeGeneratedLive: "Generated (live)",
  canvasNodeGeneratedBaked: "Generated (baked)",
  canvasActionAddControl: "Add control",
  canvasNodeControlTitle: "Control",
  canvasActorInspectorLabel: "Actor settings",
  canvasActorAddConfig: "Add actor configuration",
  canvasActorRemoveConfig: "Remove actor configuration",
  canvasActorEnabledLabel: "Enabled",
  canvasActorTagsLabel: "Tags (comma-separated)",
  canvasActorTagsPlaceholder: "hero, enemy",
  canvasActorInitialStateLabel: "Initial state (JSON)",
  canvasActorStateLabel: "Runtime state",
  canvasActorStateInvalid: "State must be a valid bounded JSON object.",
  canvasActorStateEmpty: "No actor runtime state yet.",
  canvasActorWorldLabel: "Actor world settings",
  canvasActorWorldVariablesLabel: "World variables (JSON)",
  canvasActorWorldVariablesInvalid:
    "World variables must be a valid bounded JSON object.",
  canvasActorTickRateLabel: "Tick rate (1–60)",
  canvasActorMaxActionsLabel: "Max actions per tick",
  canvasActorMaxEventsLabel: "Max events per tick",
  canvasActorDiagnosticsLabel: "Actor diagnostics",
  canvasActorDiagnosticsEmpty: "No actor diagnostics.",
  canvasActorReset: "Reset runtime",
  canvasActorResetAnnounce: "Actor runtime reset",
  canvasActorLifecycleLabel: "Lifecycle",
  canvasActorSpawnAtLabel: "Spawn at (ms)",
  canvasActorDespawnAtLabel: "Despawn at (ms)",
  canvasActorBehaviorLabel: "Behavior",
  canvasActorBehaviorNone: "None",
  canvasActorBehaviorDsl: "Behavior DSL",
  canvasActorBehaviorPlugin: "Plugin behavior",
  canvasActorBehaviorProgramLabel: "Behavior program",
  canvasActorSeedLabel: "Seed",
  canvasActorPluginDescriptorLabel: "Plugin descriptor",
  canvasActorPluginNotFound:
    "No active plugin behavior node matches this descriptor.",
  canvasActorPluginRoleDenied:
    "This plugin motion node does not allow behavior mode.",
  canvasActorPluginUnavailable:
    "Plugin motion host is unavailable; behavior fails closed.",
  canvasActorPluginInvokeFailed: "Plugin behavior invocation failed.",
  canvasActorPluginConfigLabel: "Behavior config (JSON)",
  canvasActorPluginFieldsLabel: "Plugin behavior configuration",
  canvasActorPluginSchemaEmpty:
    "This plugin behavior node declares no config fields.",
  canvasActorPluginFieldInvalid:
    "Plugin behavior field value is invalid or out of range.",
  canvasActorPluginJsonInvalid: "Plugin behavior config JSON is invalid.",
  canvasActorControlsLabel: "Controls",
  canvasActorControlAdd: "Add control",
  canvasActorControlRemove: "Delete control",
  canvasActorControlApply: "Apply control",
  canvasActorControlIdLabel: "Control ID",
  canvasActorControlLabelLabel: "Control label",
  canvasActorControlKindLabel: "Control kind",
  canvasActorControlKindButton: "Button",
  canvasActorControlKindToggle: "Toggle",
  canvasActorControlStateVariableLabel: "State variable",
  canvasActorActionLabel: "Action",
  canvasActorActionTypeLabel: "Action type",
  canvasActorActionTargetLabel: "Target",
  canvasActorActionTargetSelf: "Self (source node)",
  canvasActorActionPropertyLabel: "Property",
  canvasActorActionValueLabel: "Value",
  canvasActorActionNameLabel: "Name",
  canvasActorActionPayloadLabel: "Payload (JSON)",
  canvasActorActionTimeMsLabel: "Time (ms)",
  canvasActorActionFrameLabel: "Frame",
  canvasActorActionZoomLabel: "Zoom",
  canvasActorActionDurationLabel: "Duration (ms)",
  canvasActorActionDeltaLabel: "Delta",
  canvasActorActionInvalid: "Action is invalid; previous value kept.",
  canvasActorActionUnsupported:
    "This action type cannot be edited in the form builder.",
  canvasActorNodeControlsLabel: "Actor controls",
  canvasActorControlAnnounceFormat: "Control {label} activated",
  canvasActorPanelLabel: "Actor world and debug",
  canvasActorPanelToggle: "Toggle actor panel",
  canvasActorPanelHide: "Hide actor panel",
  canvasActorControlInvalid:
    "Control definition is invalid; previous value kept.",
  canvasActorWorldInvalid: "World settings are invalid; previous value kept.",
  canvasActorActorInvalid:
    "Actor configuration is invalid; previous value kept.",
  canvasActorBehaviorInvalid:
    "Behavior program is invalid; previous value kept.",
};

const ZH_CN_CANVAS_TRANSLATIONS: CanvasTranslationCatalog = {
  canvasPanelLabel: "画布",
  canvasToolbarLabel: "画布工具与操作",
  canvasToolSelect: "选择",
  canvasToolPan: "平移",
  canvasToolPen: "钢笔",
  canvasToolHighlighter: "荧光笔",
  canvasToolEraser: "对象橡皮擦",
  canvasToolLasso: "套索选择",
  canvasToolClear: "清空墨迹",
  canvasActionAddNote: "添加笔记",
  canvasActionAddVaultNote: "添加 Vault 笔记",
  canvasActionAddFile: "添加文件",
  canvasActionAddImage: "添加图片",
  canvasActionAddVisual: "添加视觉引用",
  canvasActionAddEvidence: "添加证据",
  canvasActionAddGroup: "添加分组",
  canvasActionDuplicate: "复制副本",
  canvasActionDelete: "删除",
  canvasActionZoomIn: "放大",
  canvasActionZoomOut: "缩小",
  canvasActionFitView: "适应视图",
  canvasActionUndo: "撤销",
  canvasActionRedo: "重做",
  canvasActionSave: "保存画布",
  canvasActionCopy: "复制",
  canvasActionPaste: "粘贴",
  canvasActionFront: "置于顶层",
  canvasActionBack: "置于底层",
  canvasActionGroupSelection: "将所选分组",
  canvasActionAskAgent: "询问 Agent 关于所选内容",
  canvasActionMoveInkLayer: "将墨迹移至当前图层",
  canvasActionDeleteInk: "删除所选墨迹",
  canvasLayersLabel: "画布图层",
  canvasLayerBackground: "背景",
  canvasLayerDefault: "默认",
  canvasLayerForeground: "前景墨迹",
  canvasLayerVisible: "可见",
  canvasLayerLocked: "锁定",
  canvasLayerOpacity: "图层不透明度",
  canvasLayerActive: "设为当前墨迹图层",
  canvasEdgeLabel: "连线标签",
  canvasEdgeType: "连线类型",
  canvasEdgeTypeDefault: "贝塞尔",
  canvasEdgeTypeStraight: "直线",
  canvasEdgeTypeStep: "折线",
  canvasEdgeTypeSmoothstep: "平滑折线",
  canvasEdgeTypeBezier: "贝塞尔",
  canvasZoomIndicator: "缩放",
  canvasStatsFormat: "{nodes} 节点 · {edges} 连线 · {strokes} 笔迹",
  canvasEmptyHint:
    "添加节点或使用钢笔 (P) 绘制。按住空格或用平移工具移动画布。",
  canvasLoading: "正在加载画布…",
  canvasReadOnly: "只读画布",
  canvasUnknownRenderer: "该画布文件的架构版本不受支持，仅以只读方式显示。",
  canvasUnknownNodeType: "未知节点类型",
  canvasNodeUnknownType: "未知节点",
  canvasNodeNoteTitle: "笔记",
  canvasNodeVaultNoteTitle: "Vault 笔记",
  canvasNodeFileTitle: "文件",
  canvasNodeImageTitle: "图片",
  canvasNodeVisualTitle: "视觉引用",
  canvasNodeEvidenceTitle: "证据",
  canvasNodeMathTitle: "公式",
  canvasNodeMathPlaceholder: "输入 LaTeX 公式（如 \\frac{1}{2} + x^2）…",
  canvasNodeMathError: "公式渲染回退",
  canvasNodeGroupTitle: "分组",
  canvasNodeGeneratorTitle: "生成器",
  canvasNodeOpenReference: "打开引用",
  canvasNodePathLabel: "Vault 路径",
  canvasNodeTextPlaceholder: "写一条笔记…",
  canvasNodeTitlePlaceholder: "标题",
  canvasNodeGroupTitlePlaceholder: "分组标题",
  canvasNodeReferenceMissing: "无 Vault 引用",
  canvasNodeReferenceUnsupported: "引用不可用",
  canvasNodeUnknownHint: "已保留未知节点类型与字段。",
  canvasNodeDeclarativeFormLabel: "节点配置",
  canvasNodeDeclarativeTableLabel: "节点表格",
  canvasNodeDeclarativeMarkdownLabel: "节点 Markdown",
  canvasNodeDeclarativeImageLabel: "节点图片",
  canvasNodeDeclarativeEmpty: "未配置字段。",
  canvasNodeImageUnavailable: "图片不可用",
  canvasNodeSandboxTitle: "沙箱渲染器",
  canvasNodeSandboxLoading: "正在加载沙箱渲染器…",
  canvasNodeSandboxUnavailable: "当前宿主无法使用沙箱渲染器。",
  canvasNodeSandboxLimit: "此画布已达到沙箱渲染器数量上限。",
  canvasNodeSandboxError: "沙箱渲染器意外停止。",
  canvasNodeSandboxReload: "重新加载渲染器",
  canvasNodeRendererError: "节点渲染器失败。",
  canvasNodeRendererMissing: "未内置受信任的节点渲染器。",
  canvasNodeExportFormatsLabel: "导出格式",
  canvasInkBrushesLabel: "墨迹画笔",
  canvasInkSelectedFormat: "已选择 {count} 条墨迹",
  canvasInkSelectionHint:
    "在选择模式下拖动所选墨迹或按 Delete 删除；方向键可微调位置。",
  canvasInkSemanticLabel: "画布墨迹笔迹",
  canvasInkToolActive: "已激活{tool}工具",
  canvasInkSaved: "画布已保存",
  canvasInkPenOnlyLabel: "仅手写笔",
  canvasInkPenOnlyHint: "防误触：墨迹工具仅接受手写笔输入",
  canvasInkPenOnlyEnabled: "已开启仅手写笔落墨模式",
  canvasInkPenOnlyDisabled: "已关闭仅手写笔落墨模式",
  canvasInkBrushToolbarLabel: "画笔设置",
  canvasBrushColorLabel: "颜色",
  canvasBrushCustomColorLabel: "自定义颜色",
  canvasBrushColorThemeInk: "主题墨色",
  canvasBrushColorAccent: "强调色",
  canvasBrushColorCrimson: "绯红",
  canvasBrushColorAmber: "琥珀",
  canvasBrushColorEmerald: "翠绿",
  canvasBrushColorCobalt: "钴蓝",
  canvasBrushColorViolet: "紫罗兰",
  canvasBrushColorYellow: "明黄",
  canvasBrushColorLime: "青柠",
  canvasBrushColorSky: "天蓝",
  canvasBrushColorPink: "粉红",
  canvasBrushColorOrange: "橙色",
  canvasBrushWidthLabel: "粗细",
  canvasBrushOpacityLabel: "不透明度",
  canvasBrushStreamlineLabel: "防抖",
  canvasBrushSmoothingLabel: "平滑",
  canvasBrushThinningLabel: "压感粗细",
  canvasBrushResetLabel: "重置",
  canvasBrushResetAnnouncement: "画笔设置已重置为默认值",
  canvasEraserModeLabel: "模式",
  canvasEraserModeObject: "整笔",
  canvasEraserModeSplit: "分段",
  canvasEraserModeObjectHint: "整条删除触碰到的笔迹",
  canvasEraserModeSplitHint: "仅擦除经过的局部并将笔迹分段",
  canvasToolShape: "图形",
  canvasShapeKindLabel: "形状",
  canvasShapeLine: "直线",
  canvasShapeArrow: "箭头",
  canvasShapeRectangle: "矩形",
  canvasShapeEllipse: "椭圆",
  canvasShapeSnapHint: "按住 Shift 吸附 45° 角度或锁定 1:1 比例",
  canvasShapeAutoSnapLabel: "自动规整",
  canvasShapeAutoSnapHint: "落笔末尾稍作停顿，自动规整为直线、矩形或椭圆",
  canvasStylusSettingsLabel: "压感笔",
  canvasStylusSettingsHint: "调节数位笔压感曲线与笔身侧键功能",
  canvasPressureCurveLabel: "压感曲线",
  canvasPressurePresetSoft: "轻柔",
  canvasPressurePresetLinear: "线性",
  canvasPressurePresetFirm: "偏硬",
  canvasPressureGammaLabel: "伽马",
  canvasBarrelActionLabel: "笔身侧键",
  canvasBarrelActionPan: "平移",
  canvasBarrelActionEraser: "橡皮擦",
  canvasBarrelActionNone: "关闭",
  canvasPaperToggleLabel: "纸张",
  canvasPaperTemplateLabel: "背景模板",
  canvasPaperTemplateGrid: "网格",
  canvasPaperTemplateDotGrid: "点阵",
  canvasPaperTemplateRuled: "横线",
  canvasPaperTemplateCornell: "康奈尔",
  canvasPaperTemplateBlank: "空白",
  canvasPaperLayoutLabel: "页面布局",
  canvasPaperLayoutInfinite: "无限画布",
  canvasPaperLayoutA4: "A4 分页",
  canvasPaperLayoutLetter: "Letter 分页",
  canvasPaperAddPageLabel: "+ 加页",
  canvasPaperPagesFormat: "{count} 页",
  canvasInkRecolorLabel: "改色",
  canvasInkRestyleWidthLabel: "线宽",
  canvasInkRestyleOpacityLabel: "不透明度",
  canvasInkRotateCcwLabel: "-15°",
  canvasInkRotateCwLabel: "+15°",
  canvasInkScaleDownLabel: "-10%",
  canvasInkScaleUpLabel: "+10%",
  canvasInkLinkLabel: "关联墨迹",
  canvasInkLinkKindLabel: "类型",
  canvasInkLinkPathLabel: "Vault 路径",
  canvasInkLinkKvcsIdLabel: "KVCS ID",
  canvasInkLinkCitationLabel: "引用说明",
  canvasInkLinkApplyLabel: "应用关联",
  canvasInkOpenLinkLabel: "打开关联",
  canvasPdfBackdropPagesFormat: "PDF · {count} 页",
  canvasPdfExportAnnotatedLabel: "导出批注 PDF",
  canvasConflictTitle: "磁盘上的画布已更改",
  canvasConflictBody:
    "检测到外部编辑。请从磁盘重新加载，或用本地画布覆盖磁盘。",
  canvasConflictReload: "从磁盘重新加载",
  canvasConflictOverwrite: "覆盖磁盘",
  canvasConflictSaveCopy: "另存为副本",
  canvasConflictClose: "忽略",
  canvasDeletedTitle: "磁盘上的画布已被删除",
  canvasDeletedBody: "文件已在 Kveria 外部被移除，可以重新保存到磁盘。",
  canvasDeletedSaveBack: "保存回磁盘",
  canvasReadOnlyBanner:
    "此 SourceRef 为只读，更改仅保存在内存中，无法保存到此处。",
  canvasSaveError: "画布保存失败",
  canvasMinimapLabel: "画布小地图",
  canvasFocusRegionLabel: "画布工作区",
  canvasShortcutLegend:
    "V 选择 · H 平移 · P 钢笔 · Y 荧光笔 · E 橡皮擦 · L 套索 · Esc 选择 · 空格 平移 · Ctrl/Cmd+Z 撤销 · Ctrl/Cmd+S 保存",
  canvasNodeStatusMissing: "引用缺失",
  canvasNodeStatusStale: "引用已过期",
  canvasSavedGraphViewBadge: "已保存画布视图",
  canvasSavedGraphViewSnapshot: "快照",
  canvasSavedGraphViewLinked: "链接视图",
  canvasSavedGraphViewLiveMaterialized: "已从当前 Vault 图谱实时生成",
  canvasSavedGraphViewSnapshotDescription:
    "独立快照副本，不受后续 Vault 变更影响。",
  canvasSavedGraphViewLinkedDescription:
    "实时链接当前 Vault 图谱，并保留已保存的元数据与固定位置。",
  canvasSavedGraphViewMissingFormat: "{count} 个缺失",
  canvasSavedGraphViewStaleFormat: "{count} 个过期",
  canvasSavedGraphViewUnsupported:
    "已保存图谱视图元数据架构版本不受支持，仅以只读方式保留。",
  canvasSavedGraphViewRefresh: "从 Vault 图谱刷新",
  canvasLinkedViewBadge: "链接画布视图",
  canvasLinkedViewModeLinked: "链接",
  canvasLinkedViewModeSnapshot: "快照",
  canvasLinkedViewSourceLabel: "来源",
  canvasLinkedViewPluginLabel: "插件",
  canvasLinkedViewLinkedDescription:
    "由绑定的来源文件投影生成；请显式刷新以从来源与插件更新。",
  canvasLinkedViewSnapshotDescription: "独立快照副本，不依赖来源文件或插件。",
  canvasLinkedViewRefresh: "从来源刷新",
  canvasLinkedViewSaveSnapshot: "保存快照",
  canvasLinkedViewSaveLinkedView: "保存链接视图",
  canvasLinkedViewRefreshing: "刷新中…",
  canvasLinkedViewUnsupported:
    "链接画布视图元数据架构版本不受支持，仅以只读方式保留。",
  canvasLinkedViewDiagnosticsLabel: "链接视图诊断",
  canvasLinkedViewDiagnosticSourceTampered:
    "绑定的来源自投影以来已变更；请显式刷新以重新投影。",
  canvasLinkedViewDiagnosticMissingSource:
    "绑定的来源文件已从所属 SourceRef 中缺失。",
  canvasLinkedViewDiagnosticPluginUnavailable:
    "投影插件已禁用、被撤销或不可用。",
  canvasLinkedViewDiagnosticProjectionUnavailable:
    "此来源绑定对应的投影查看器不可用。",
  canvasActionExport: "导出",
  canvasActionImport: "导入 .canvas",
  canvasExportDialogTitle: "导出画布",
  canvasExportDialogDescription:
    "将画布本地导出到当前 Vault，并自动避免重名冲突。",
  canvasExportScopeLegend: "范围",
  canvasExportScopeCanvas: "整个画布",
  canvasExportScopeSelection: "所选内容",
  canvasExportScopeSelectionHint: "使用所选节点、连线与墨迹笔迹。",
  canvasExportFormatLegend: "格式",
  canvasExportFormatKvCanvas: ".kvcanvas（无损）",
  canvasExportFormatCanvas: "JSON Canvas (.canvas)",
  canvasExportFormatMarkdown: "Markdown (.md)",
  canvasExportFormatMermaid: "Mermaid (.mmd)",
  canvasExportFormatSvg: "SVG 快照 (.svg)",
  canvasExportFormatPng: "PNG 快照 (.png)",
  canvasExportFormatAnimatedSvg: "动画 SVG (.svg)",
  canvasExportFormatVideo: "WebM 视频 (.webm)",
  canvasExportFormatPdf: "PDF 文档 (.pdf)",
  canvasExportFormatHtml: "HTML 快照 (.html)",
  canvasExportFormatExcalidraw: "Excalidraw (.excalidraw)",
  canvasExportFormatDrawio: "Draw.io 图表 (.drawio)",
  canvasExportTimeLabel: "帧时间（秒）",
  canvasExportFrameRateLabel: "帧率 (fps)",
  canvasExportDurationLabel: "时长（秒）",
  canvasExportMotionHint: "默认使用画布时间轴；视频最长 120 秒。",
  canvasExportFileNameLabel: "文件名",
  canvasExportFileNamePlaceholder: "canvas-export",
  canvasExportThemeLegend: "主题",
  canvasExportThemeLight: "浅色",
  canvasExportThemeDark: "深色",
  canvasExportBackgroundLegend: "背景",
  canvasExportBackgroundTheme: "主题",
  canvasExportBackgroundTransparent: "透明",
  canvasExportScaleLegend: "缩放",
  canvasExportScale1x: "1x",
  canvasExportScale2x: "2x",
  canvasExportWarningsTitle: "保真度警告",
  canvasExportNoWarnings: "此格式未检测到数据丢失。",
  canvasExportWhatWillBeLost: "将会发生的变化：",
  canvasExportSkippedNodes: "{count} 个不支持的节点",
  canvasExportSkippedNodesCount: "已跳过 {count} 个节点",
  canvasExportSummary: "{format} · {fidelity} · {bytes}",
  canvasExportFidelityLossless: "无损",
  canvasExportFidelityLossy: "有损",
  canvasExportFidelitySnapshot: "视觉快照",
  canvasExportCancel: "取消",
  canvasExportConfirm: "导出",
  canvasExportBusy: "正在导出…",
  canvasExportSuccess: "已导出到 {path}",
  canvasExportRenamed: "已导出到 {path}（已重命名以避免冲突）",
  canvasExportErrorFallback: "画布导出失败。",
  canvasExportErrorEmptyCanvas: "画布为空；请先添加节点、连线或墨迹再导出。",
  canvasExportErrorEmptySelection:
    "当前没有所选内容；请先选择节点、连线或墨迹再导出所选范围。",
  canvasExportErrorTooLarge:
    "导出内容超出大小限制；请减少节点、墨迹、缩放比例、帧率或时长。",
  canvasExportErrorRasterUnavailable: "当前环境无法导出 PNG 或 WebM 视频。",
  canvasExportErrorUnsupported: "不支持此导出格式。",
  canvasExportErrorUnavailable: "当前宿主无法导出画布。",
  canvasExportErrorPath: "导出路径位于当前 Vault 之外或不安全。",
  canvasExportErrorReadOnly: "目标 SourceRef 为只读。",
  canvasExportErrorSourceConflict: "导出会覆盖源画布文件；请更换名称。",
  canvasExportErrorExists: "已存在同名文件；请更换名称。",
  canvasExportErrorInvalid: "导出请求无效。",
  canvasImportSuccess: "已导入 {name}",
  canvasImportWarningsTitle: "导入警告",
  canvasImportErrorFallback: "画布导入失败。",
  canvasImportErrorEmpty: "所选 .canvas 文件为空。",
  canvasImportErrorTooLarge: "所选 .canvas 文件超过 16 MiB。",
  canvasImportErrorInvalid: "所选文件不是有效的 JSON Canvas 文档。",
  canvasImportErrorUnavailable: "当前宿主无法导入画布。",
  canvasTimelineDockLabel: "动效时间轴",
  canvasTimelineInitialize: "初始化时间轴",
  canvasTimelineInitializeAnnounce: "时间轴已初始化",
  canvasTimelinePlay: "播放",
  canvasTimelinePause: "暂停",
  canvasTimelineStepBack: "上一帧",
  canvasTimelineStepForward: "下一帧",
  canvasTimelineScrub: "时间轴位置",
  canvasTimelineTimeFormat: "{time} 秒 · 第 {frame} 帧",
  canvasTimelineFps: "帧率",
  canvasTimelineDuration: "时长（毫秒）",
  canvasTimelineLoop: "循环",
  canvasTimelineSpeed: "速度",
  canvasTimelineTargetLabel: "目标",
  canvasTimelineTargetKindLabel: "目标类型",
  canvasTimelineTargetIdLabel: "目标元素",
  canvasTimelineTargetCamera: "目标镜头",
  canvasTimelineTargetNode: "节点",
  canvasTimelineTargetEdge: "连线",
  canvasTimelineTargetStroke: "墨迹",
  canvasTimelineTargetLayer: "图层",
  canvasTimelinePropertyLabel: "属性",
  canvasTimelineValueLabel: "值",
  canvasTimelineEasingLabel: "缓动",
  canvasTimelineKeyframeAdd: "添加关键帧",
  canvasTimelineKeyframeAdded: "已在 {time} 毫秒处添加关键帧",
  canvasTimelineKeyframeUpdated: "已更新 {time} 毫秒处的关键帧",
  canvasTimelineKeyframeDeleted: "关键帧已删除",
  canvasTimelineTrackDeleted: "轨道已删除",
  canvasTimelineTracksLabel: "动效轨道",
  canvasTimelineNoTracks: "暂无关键帧",
  canvasTimelineDeleteTrack: "删除轨道",
  canvasTimelineDeleteKeyframe: "删除关键帧",
  canvasTimelineSeekKeyframe: "跳转到关键帧",
  canvasTimelineUpdated: "时间轴已更新",
  canvasTimelineErrorInvalidFps: "帧率必须为 1 到 120 之间的整数。",
  canvasTimelineErrorInvalidDuration: "时长必须在 1 到 3600000 毫秒之间。",
  canvasTimelineErrorInvalidValue: "该值对所选属性无效。",
  canvasTimelineErrorInvalidEasing: "缓动无效。",
  canvasTimelineErrorMissingTarget: "请先选择节点、连线、墨迹或图层。",
  canvasTimelineErrorMissingTimeline: "请先初始化时间轴。",
  canvasTimelineErrorKeyframeLimit: "轨道关键帧数量已达上限。",
  canvasTimelineErrorTrackLimit: "时间轴轨道数量已达上限。",
  canvasTimelineErrorKeyframeTime: "关键帧时间必须在时间轴时长范围内。",
  canvasTimelineErrorCommandFailed: "时间轴更新失败。",
  canvasTimelineEasingLinear: "线性",
  canvasTimelineEasingEaseIn: "缓入",
  canvasTimelineEasingEaseOut: "缓出",
  canvasTimelineEasingEaseInOut: "缓入缓出",
  canvasTimelineEasingHold: "保持",
  canvasTimelineEasingCubicBezier: "三次贝塞尔",
  canvasMotionPropertyPositionX: "位置 X",
  canvasMotionPropertyPositionY: "位置 Y",
  canvasMotionPropertyWidth: "宽度",
  canvasMotionPropertyHeight: "高度",
  canvasMotionPropertyRotation: "旋转",
  canvasMotionPropertyScale: "缩放",
  canvasMotionPropertyOpacity: "不透明度",
  canvasMotionPropertyFill: "填充",
  canvasMotionPropertyStroke: "描边",
  canvasMotionPropertyTextColor: "文字颜色",
  canvasMotionPropertyFontSize: "字体大小",
  canvasMotionPropertyVisible: "可见",
  canvasMotionPropertyStrokeWidth: "描边宽度",
  canvasMotionPropertyDrawProgress: "绘制进度",
  canvasMotionPropertyPanX: "镜头 X",
  canvasMotionPropertyPanY: "镜头 Y",
  canvasMotionPropertyZoom: "缩放",
  canvasActionAddGenerator: "添加生成器",
  canvasGeneratorInspectorLabel: "生成器设置",
  canvasGeneratorTitleLabel: "标题",
  canvasGeneratorEngineLabel: "引擎",
  canvasGeneratorModeLabel: "模式",
  canvasGeneratorModeLive: "实时",
  canvasGeneratorModeBake: "烘焙",
  canvasGeneratorSeedLabel: "种子",
  canvasGeneratorProgramLabel: "程序",
  canvasGeneratorBake: "运行并烘焙",
  canvasGeneratorClear: "清除输出",
  canvasGeneratorStatusLabel: "生成器状态",
  canvasGeneratorStatusIdle: "暂无输出",
  canvasGeneratorStatusLive: "实时输出",
  canvasGeneratorStatusBaked: "已烘焙输出",
  canvasGeneratorStatusCleared: "输出已清除",
  canvasGeneratorStatusError: "生成器错误",
  canvasGeneratorBakeSuccessFormat:
    "已烘焙 {nodes} 个节点 · {edges} 条连线 · {strokes} 条墨迹 · {tracks} 条轨道",
  canvasGeneratorPluginUnavailable:
    "插件动效宿主不可用；请安装或启用插件宿主以运行此生成器。",
  canvasGeneratorEnginePluginLabel: "插件",
  canvasGeneratorPluginInfoLabel: "插件描述",
  canvasGeneratorPluginIdLabel: "插件 ID",
  canvasGeneratorNodeTypeLabel: "节点类型",
  canvasGeneratorTypeVersionLabel: "类型版本",
  canvasGeneratorConfigLabel: "配置",
  canvasGeneratorPluginNotFound: "在启用中的插件贡献中未找到插件动效节点描述。",
  canvasGeneratorPluginRoleDenied: "该插件动效节点不支持生成器模式。",
  canvasGeneratorPluginInvokeFailed: "插件动效节点调用失败。",
  canvasGeneratorPluginFieldsLabel: "插件配置字段",
  canvasGeneratorPluginSchemaEmpty: "此插件动效节点未声明配置字段。",
  canvasGeneratorPluginStatusLabel: "描述状态",
  canvasGeneratorPluginFieldInvalid: "配置字段值无效或超出范围。",
  canvasGeneratorPluginJsonInvalid: "配置 JSON 无效；请输入有效的 JSON 值。",
  canvasGeneratorUpdateError: "生成器更新失败。",
  canvasGeneratorSeedError: "种子必须为非负整数。",
  canvasGeneratorClearSuccess: "生成器输出已清除",
  canvasGeneratorClearError: "无法清除生成器输出。",
  canvasGeneratorBakeError: "无法烘焙生成器输出。",
  canvasNodeGeneratedLive: "已生成（实时）",
  canvasNodeGeneratedBaked: "已生成（烘焙）",
  canvasActionAddControl: "添加控件",
  canvasNodeControlTitle: "控件",
  canvasActorInspectorLabel: "Actor 设置",
  canvasActorAddConfig: "添加 Actor 配置",
  canvasActorRemoveConfig: "移除 Actor 配置",
  canvasActorEnabledLabel: "启用",
  canvasActorTagsLabel: "标签（逗号分隔）",
  canvasActorTagsPlaceholder: "主角, 敌人",
  canvasActorInitialStateLabel: "初始状态（JSON）",
  canvasActorStateLabel: "运行时状态",
  canvasActorStateInvalid: "状态必须是有效的有界 JSON 对象。",
  canvasActorStateEmpty: "暂无 Actor 运行时状态。",
  canvasActorWorldLabel: "Actor 世界设置",
  canvasActorWorldVariablesLabel: "世界变量（JSON）",
  canvasActorWorldVariablesInvalid: "世界变量必须是有效的有界 JSON 对象。",
  canvasActorTickRateLabel: "Tick 频率（1–60）",
  canvasActorMaxActionsLabel: "每 Tick 最大动作数",
  canvasActorMaxEventsLabel: "每 Tick 最大事件数",
  canvasActorDiagnosticsLabel: "Actor 诊断",
  canvasActorDiagnosticsEmpty: "暂无 Actor 诊断。",
  canvasActorReset: "重置运行时",
  canvasActorResetAnnounce: "Actor 运行时已重置",
  canvasActorLifecycleLabel: "生命周期",
  canvasActorSpawnAtLabel: "出现时间（毫秒）",
  canvasActorDespawnAtLabel: "消失时间（毫秒）",
  canvasActorBehaviorLabel: "行为",
  canvasActorBehaviorNone: "无",
  canvasActorBehaviorDsl: "行为 DSL",
  canvasActorBehaviorPlugin: "插件行为",
  canvasActorBehaviorProgramLabel: "行为程序",
  canvasActorSeedLabel: "种子",
  canvasActorPluginDescriptorLabel: "插件描述",
  canvasActorPluginNotFound: "没有启用的插件行为节点匹配该描述。",
  canvasActorPluginRoleDenied: "该插件动效节点不支持行为模式。",
  canvasActorPluginUnavailable: "插件动效宿主不可用；行为已安全失败。",
  canvasActorPluginInvokeFailed: "插件行为调用失败。",
  canvasActorPluginConfigLabel: "行为配置（JSON）",
  canvasActorPluginFieldsLabel: "插件行为配置",
  canvasActorPluginSchemaEmpty: "该插件行为节点未声明配置字段。",
  canvasActorPluginFieldInvalid: "插件行为字段值无效或超出范围。",
  canvasActorPluginJsonInvalid: "插件行为配置 JSON 无效。",
  canvasActorControlsLabel: "控件",
  canvasActorControlAdd: "添加控件",
  canvasActorControlRemove: "删除控件",
  canvasActorControlApply: "应用控件",
  canvasActorControlIdLabel: "控件 ID",
  canvasActorControlLabelLabel: "控件标签",
  canvasActorControlKindLabel: "控件类型",
  canvasActorControlKindButton: "按钮",
  canvasActorControlKindToggle: "开关",
  canvasActorControlStateVariableLabel: "状态变量",
  canvasActorActionLabel: "动作",
  canvasActorActionTypeLabel: "动作类型",
  canvasActorActionTargetLabel: "目标",
  canvasActorActionTargetSelf: "自身（源节点）",
  canvasActorActionPropertyLabel: "属性",
  canvasActorActionValueLabel: "值",
  canvasActorActionNameLabel: "名称",
  canvasActorActionPayloadLabel: "载荷（JSON）",
  canvasActorActionTimeMsLabel: "时间（毫秒）",
  canvasActorActionFrameLabel: "帧",
  canvasActorActionZoomLabel: "缩放",
  canvasActorActionDurationLabel: "时长（毫秒）",
  canvasActorActionDeltaLabel: "增量",
  canvasActorActionInvalid: "动作无效；已保留原值。",
  canvasActorActionUnsupported: "此动作类型无法在表单编辑器中编辑。",
  canvasActorNodeControlsLabel: "Actor 控件",
  canvasActorControlAnnounceFormat: "控件 {label} 已激活",
  canvasActorPanelLabel: "Actor 世界与调试",
  canvasActorPanelToggle: "切换 Actor 面板",
  canvasActorPanelHide: "隐藏 Actor 面板",
  canvasActorControlInvalid: "控件定义无效；已保留原值。",
  canvasActorWorldInvalid: "世界设置无效；已保留原值。",
  canvasActorActorInvalid: "Actor 配置无效；已保留原值。",
  canvasActorBehaviorInvalid: "行为程序无效；已保留原值。",
};

const CANVAS_I18N_DICTIONARY: Readonly<
  Record<LocaleId, CanvasTranslationCatalog>
> = {
  en: EN_CANVAS_TRANSLATIONS,
  "zh-CN": ZH_CN_CANVAS_TRANSLATIONS,
};

/**
 * Resolves the localized Canvas panel translation catalog.
 *
 * @param locale Active UI locale.
 * @returns Localized catalog for `en` or `zh-CN`.
 */
export function getCanvasTranslations(
  locale: LocaleId,
): CanvasTranslationCatalog {
  return CANVAS_I18N_DICTIONARY[locale] ?? EN_CANVAS_TRANSLATIONS;
}
