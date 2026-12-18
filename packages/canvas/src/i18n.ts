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
  readonly canvasNodeGroupTitle: string;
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
  canvasNodeGroupTitle: "Group",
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
  canvasNodeGroupTitle: "分组",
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
