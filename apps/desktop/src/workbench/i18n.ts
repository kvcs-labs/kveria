import type { LocaleId } from "@kveria/core";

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
  readonly statusSynced: string;
  readonly statusRelocated: string;
  readonly statusMissing: string;
  readonly statusStale: string;
  readonly locateMovedFolder: string;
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
  readonly settingsAppearanceSection: string;
  readonly settingsLocaleLabel: string;
  readonly settingsThemeLabel: string;
  readonly settingsThemeSystem: string;
  readonly settingsThemeLight: string;
  readonly settingsThemeDark: string;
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
  readonly settingsImportKvpkgHeading: string;
  readonly settingsImportKvpkgPathLabel: string;
  readonly settingsImportKvpkgPathPlaceholder: string;
  readonly settingsImportKvpkgButton: string;
  readonly settingsImportKvpkgPickerLabel: string;
  readonly settingsImportKvpkgSuccess: string;
  readonly agentsTabTitle: string;
  readonly agentsTabBody: string;
  readonly agentsRuntimeLabel: string;
  readonly agentsAirGapStatusOn: string;
  readonly agentsAirGapStatusOff: string;
  readonly vimCommandInputLabel: string;
  readonly errorCodeSourceNotFound: string;
  readonly errorCodeVaultNotFound: string;
  readonly errorCodePluginBundleInvalid: string;
  readonly errorCodeCapabilityDenied: string;
  readonly errorCodeRateLimited: string;
  readonly errorCodeOffline: string;
  readonly errorFallbackGeneric: string;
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
    statusSynced: "Synced",
    statusRelocated: "Relocated",
    statusMissing: "Missing",
    statusStale: "Stale",
    locateMovedFolder: "Locate Moved Folder",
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
    settingsAppearanceSection: "Language & Appearance",
    settingsLocaleLabel: "Interface Language",
    settingsThemeLabel: "Color Theme",
    settingsThemeSystem: "Follow System",
    settingsThemeLight: "Light Paper",
    settingsThemeDark: "Dark Graphite",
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
    settingsImportKvpkgHeading: "Import Local .kvpkg",
    settingsImportKvpkgPathLabel: "Local .kvpkg bundle filename or path",
    settingsImportKvpkgPathPlaceholder: "my-reader-addon.kvpkg",
    settingsImportKvpkgButton: "Import Local .kvpkg",
    settingsImportKvpkgPickerLabel: "Choose .kvpkg plugin package",
    settingsImportKvpkgSuccess:
      "Local .kvpkg plugin bundle registered in sandboxed list.",
    agentsTabTitle: "Agent Multiplexer & Governance",
    agentsTabBody:
      "Coordinate isolated agent terminals while enforcing per-turn budget caps and Air-Gap boundaries.",
    agentsRuntimeLabel: "Active Runtime",
    agentsAirGapStatusOn: "Air-Gapped: External Cloud Blocked",
    agentsAirGapStatusOff: "Standard Policy: Confirmation Threshold Active",
    vimCommandInputLabel: "Vim preview command input",
    errorCodeSourceNotFound:
      "That source folder could not be found at its previous location. Use Locate Moved Folder to re-link it.",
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
    errorFallbackGeneric:
      "The operation could not be completed. Review your Vault sources and try again.",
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
    statusSynced: "已同步",
    statusRelocated: "已重定位",
    statusMissing: "缺失",
    statusStale: "已过期",
    locateMovedFolder: "定位已移动文件夹",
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
    settingsAppearanceSection: "语言与外观",
    settingsLocaleLabel: "界面语言",
    settingsThemeLabel: "配色主题",
    settingsThemeSystem: "跟随系统",
    settingsThemeLight: "浅色纸张",
    settingsThemeDark: "深色石墨",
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
    settingsImportKvpkgHeading: "导入本地 .kvpkg",
    settingsImportKvpkgPathLabel: "本地 .kvpkg 插件文件名或路径",
    settingsImportKvpkgPathPlaceholder: "my-reader-addon.kvpkg",
    settingsImportKvpkgButton: "导入本地 .kvpkg",
    settingsImportKvpkgPickerLabel: "选择 .kvpkg 插件包",
    settingsImportKvpkgSuccess: "已将本地 .kvpkg 插件包安全注册到沙箱列表。",
    agentsTabTitle: "代理多路复用器与治理策略",
    agentsTabBody:
      "在强制执行单轮费用上限和离线隔离边界的前提下协同管理隔离的代理终端。",
    agentsRuntimeLabel: "当前运行时",
    agentsAirGapStatusOn: "离线隔离：已阻断外部云端连接",
    agentsAirGapStatusOff: "标准策略：已启用确认阈值保护",
    vimCommandInputLabel: "Vim 预览命令输入",
    errorCodeSourceNotFound:
      "未在原位置找到该源文件夹，请点击“定位已移动文件夹”重新关联。",
    errorCodeVaultNotFound:
      "无法打开所选 Vault 清单，请确认 Vault 目录仍然存在。",
    errorCodePluginBundleInvalid:
      "所选文件不是有效的 .kvpkg 插件包。请选择不含路径穿越片段的合法 .kvpkg 文件。",
    errorCodeCapabilityDenied: "当前操作已被沙箱权限策略拦截。",
    errorCodeRateLimited: "请求触发速率限制，请稍候后再试。",
    errorCodeOffline:
      "网络不可用或已被离线隔离模式阻断，本地 Vault 功能仍可正常使用。",
    errorFallbackGeneric: "无法完成该操作，请检查 Vault 源文件后重试。",
  },
};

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
