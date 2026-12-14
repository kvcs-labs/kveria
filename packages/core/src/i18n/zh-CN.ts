import type { TranslationCatalog } from "./en.ts";

/** Simplified Chinese (`zh-CN`) translation catalog. */
export const ZH_CN_CATALOG: TranslationCatalog = {
  appTitle: "Kveria 知识工作台",
  onboardingDialogLabel: "Kveria 首次启动向导",
  onboardingStepLanguageTitle: "选择界面语言",
  onboardingStepLanguageBody:
    "Kveria 采用零预置配置启动，磁盘上尚未创建任何配置目录。选择语言后，后续向导与工作台将立即切换为所选语言。",
  onboardingLanguageEnLabel: "English (en)",
  onboardingLanguageZhCnLabel: "简体中文 (zh-CN)",
  onboardingStepThemeTitle: "选择视觉主题",
  onboardingStepThemeBody:
    "主题会实时生效，并在完成向导后写入您的 Default Profile。",
  onboardingThemeSystem: "跟随系统",
  onboardingThemeLight: "浅色纸张",
  onboardingThemeDark: "深色石墨",
  onboardingStepVaultTourTitle: "了解 Vault 与证据优先 AI",
  onboardingStepVaultTourBody:
    "Vault 通过统一清单聚合分散在多个目录中的源文件，无需在磁盘上复制文件。",
  onboardingVaultBulletCentralized:
    "跨目录引用保持原始项目结构不变，同时在一个 Vault 中完成集中管理。",
  onboardingVaultBulletEvidence:
    "KVCS 与 QCCE 为每条检索结论绑定不可变原文跨度、引用哈希与提交边界。",
  onboardingVaultBulletSandbox:
    "所有插件、自定义模型提供方与 Agent 终端均受六层能力权限格约束。",
  onboardingStepFinishTitle: "创建 Default Profile",
  onboardingStepFinishBody:
    "首次进入将保持空白工作区，不会强行生成冗余目录。您可以立即创建 Quickstart Vault，或稍后手动打开现有 Vault。",
  onboardingCreateQuickstartVault: "创建 Quickstart Vault",
  onboardingStartEmpty: "进入空白工作区",
  onboardingNextButton: "继续",
  onboardingBackButton: "返回",
  workbenchEmptyTitle: "尚未打开 Vault",
  workbenchEmptyBody:
    "您的默认配置 ({profileDir}) 已就绪。打开现有 Vault 清单，或创建 Quickstart Vault 开始检验原文证据链。",
  workbenchCreateQuickstartButton: "新建 Quickstart Vault",
  workbenchOpenVaultButton: "打开 Vault 清单",
  workbenchSidebarTitle: "Vault 浏览器",
  workbenchTabNotes: "知识视图",
  workbenchTabEvidence: "QCCE 证据链",
  workbenchTabAgents: "Agent 终端监控",
  workbenchCommandPaletteHint: "命令面板 ({shortcut})",
  workbenchVimInactive: "Vim 文本预览：标准模式",
  workbenchVimActive: "Vim 文本预览：键盘模态已启用",
  workbenchVimPromptPlaceholder: "输入 :vim on 或 :set vim 启用",
  workbenchVimActivateButton: "执行命令",
  workbenchVimRejectedHint:
    "启用 Vim 预览模式需要显式输入 :vim on 或 :set vim。",
  workbenchQcceBadge: "QCCE 已校验 · {count} 张可溯源证据卡",
  workbenchAgentTerminalToggle: "Agent PTY 面板",
  workbenchAgentTerminalTitle: "Agent 多路终端 (xterm.js + node-pty)",
  workbenchAgentTerminalSubtitle:
    "实时观察并行 Agent 状态、CarryCtx 工作树与受控终端输出。",
  securityPermissionPromptTitle: "需要授权能力：{capability}",
  securityLayerBlocked: "能力格拦截层级：{layer}",
  coverageL0IndexedBadge: "L0 已索引 · {l0Count} 篇文档 ($0)",
  coverageL0IndexedMessage:
    "当前仅建立关键词与路径索引（共索引 {l0Count} 篇，{l1EligibleCount} 篇可抽取文档中已抽取 0 篇，默认排除 {excludedCount} 篇代码/表格文件）。语义图谱尚未抽取。",
  coverageL1PartialBadge: "L1 部分抽取 · {l1Count}/{l1EligibleCount} 篇",
  coverageL1PartialMessage:
    "已完成部分语义抽取：在 {l1EligibleCount} 篇可抽取文档中已抽取 {l1Count} 篇（待抽取 {pendingL1Count} 篇，默认排除 {excludedCount} 篇代码/表格文件）。",
  coverageL1CompleteBadge: "L1 已完整抽取 · {l1Count}/{l1EligibleCount} 篇",
  coverageL1CompleteMessage:
    "已完成 {l1EligibleCount} 篇可抽取文档中的 {l1Count} 篇语义抽取（默认保留 {excludedCount} 篇代码/表格文件仅作 L0 索引）。",
  coverageQueryUnextractedMessage:
    "仅关键词匹配（{unextractedHitCount} 篇命中文档尚未完成 L1 语义抽取，结果可能缺少语义关联）。",
};
