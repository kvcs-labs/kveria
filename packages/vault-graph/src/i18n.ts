import type { LocaleId } from "@kveria/core";

/** Localized strings rendered by the Vault Graph Panel. */
export interface VaultGraphTranslationCatalog {
  /** Panel region accessible label. */
  readonly graphRegionLabel: string;
  /** Short 2D mode label in stats. */
  readonly graphMode2d: string;
  /** Stats format containing `{nodes}` and `{edges}` placeholders. */
  readonly graphStatsFormat: string;
  /** Empty-state copy. */
  readonly graphEmpty: string;
  /** Node filter placeholder. */
  readonly graphFilterPlaceholder: string;
  /** Zoom-in button label. */
  readonly graphZoomIn: string;
  /** Zoom-out button label. */
  readonly graphZoomOut: string;
  /** Fit-all-nodes button label. */
  readonly graphFitView: string;
  /** Reheat layout button label. */
  readonly graphReheatLayout: string;
  /** Orphans filter toggle. */
  readonly graphShowOrphans: string;
  /** Tags filter toggle. */
  readonly graphShowTags: string;
  /** Interaction help legend. */
  readonly graphInteractionLegend: string;
  /** Clear focus action. */
  readonly graphClearFocus: string;
  /** Focused-neighbors notice. */
  readonly graphFocusedNeighborsNotice: string;
  /** Context menu accessible label. */
  readonly graphMenuLabel: string;
  /** Open target tab menu item. */
  readonly graphMenuOpenTab: string;
  /** Split right menu item. */
  readonly graphMenuSplitRight: string;
  /** Split down menu item. */
  readonly graphMenuSplitDown: string;
  /** Pop out floating menu item. */
  readonly graphMenuPopOut: string;
  /** Customize icon/color menu item. */
  readonly graphMenuCustomize: string;
  /** Add to virtual group menu item. */
  readonly graphMenuAddToGroup: string;
  /** Focus neighbors menu item. */
  readonly graphMenuFocusNeighbors: string;
  /** Pin position menu item. */
  readonly graphMenuPinPosition: string;
  /** Unpin position menu item. */
  readonly graphMenuUnpinPosition: string;
  /** Layer group accessible label. */
  readonly graphLayerGroupLabel: string;
  /** L0 layer button label. */
  readonly graphLayerL0: string;
  /** L1 layer button label. */
  readonly graphLayerL1: string;
  /** Both layers button label. */
  readonly graphLayerBoth: string;
  /** Global scope button label. */
  readonly graphScopeGlobal: string;
  /** Local scope button label. */
  readonly graphScopeLocal: string;
  /** Hop depth format containing `{hops}`. */
  readonly graphDepthFormat: string;
  /** Invalidated edge toggle. */
  readonly graphShowInvalidated: string;
  /** Coverage label for L0-only projections. */
  readonly graphCoverageL0Only: string;
  /** Coverage label for partial L1 projections. */
  readonly graphCoverageL1Partial: string;
  /** Coverage label for complete L1 projections. */
  readonly graphCoverageL1Complete: string;
  /** As-of controls button label. */
  readonly graphAsOfButton: string;
  /** HEAD state label. */
  readonly graphAsOfHead: string;
  /** Commit number input label. */
  readonly graphAsOfCommitLabel: string;
  /** Timestamp input label. */
  readonly graphAsOfTimestampLabel: string;
  /** Horizon input label. */
  readonly graphAsOfHorizonLabel: string;
  /** Reset as-of filters action. */
  readonly graphAsOfReset: string;
  /** Legend heading. */
  readonly graphLegendHeading: string;
  /** VALID legend label. */
  readonly graphLegendValid: string;
  /** NEEDS_REVIEW legend label. */
  readonly graphLegendNeedsReview: string;
  /** INVALIDATED legend label. */
  readonly graphLegendInvalidated: string;
  /** Provenance drawer title. */
  readonly graphProvenanceTitle: string;
  /** Jump to source action. */
  readonly graphProvenanceJump: string;
  /** Close provenance action. */
  readonly graphProvenanceClose: string;
  /** Valid status label. */
  readonly graphProvenanceStatusValid: string;
  /** Needs-review status label. */
  readonly graphProvenanceStatusNeedsReview: string;
  /** Invalidated status label. */
  readonly graphProvenanceStatusInvalidated: string;
  /** Commit label in provenance drawer. */
  readonly graphProvenanceCommit: string;
  /** K-5 span label. */
  readonly graphProvenanceSpan: string;
  /** No-quote fallback. */
  readonly graphProvenanceNoQuote: string;
  /** Jump to provenance menu item. */
  readonly graphMenuJumpProvenance: string;
  /** Empty virtual group list message. */
  readonly explorerNoGroupsYet: string;
  /** Close dialog/popover accessible label. */
  readonly settingsCloseButton: string;
}

const EN_GRAPH_TRANSLATIONS: VaultGraphTranslationCatalog = {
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
  explorerNoGroupsYet: "No virtual groups yet. Create one in Clusters mode.",
  settingsCloseButton: "Close",
};

const ZH_CN_GRAPH_TRANSLATIONS: VaultGraphTranslationCatalog = {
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
  explorerNoGroupsYet: "暂无虚拟分组，请在“虚拟分组”视图中创建。",
  settingsCloseButton: "关闭",
};

const VAULT_GRAPH_TRANSLATIONS: Readonly<
  Record<LocaleId, VaultGraphTranslationCatalog>
> = {
  en: EN_GRAPH_TRANSLATIONS,
  "zh-CN": ZH_CN_GRAPH_TRANSLATIONS,
};

/**
 * Resolves localized Vault Graph Panel strings.
 *
 * @param locale Active locale id.
 * @returns Localized graph translation catalog.
 */
export function getVaultGraphTranslations(
  locale: LocaleId,
): VaultGraphTranslationCatalog {
  return VAULT_GRAPH_TRANSLATIONS[locale] ?? EN_GRAPH_TRANSLATIONS;
}
