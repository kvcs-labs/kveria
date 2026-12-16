import type { TranslationCatalog } from "./en.ts";

/** Simplified Chinese (`zh-CN`) translation catalog. */
export const ZH_CN_CATALOG: TranslationCatalog = {
  appTitle: "Kveria 知识工作台",
  onboardingDialogLabel: "Kveria 首次启动向导",
  onboardingStepLanguageTitle: "选择界面语言",
  onboardingStepLanguageBody:
    "选择你习惯的界面语言即可开始，之后随时都能在设置中切换。",
  onboardingLanguageEnLabel: "English (en)",
  onboardingLanguageZhCnLabel: "简体中文 (zh-CN)",
  onboardingStepThemeTitle: "选择视觉主题",
  onboardingStepThemeBody:
    "挑选一个看着舒服的界面主题，还可以顺便设置你的个人头像。",
  onboardingThemeSystem: "跟随系统",
  onboardingThemeLight: "浅色纸张",
  onboardingThemeDark: "深色石墨",
  onboardingThemeObsidian: "曜石紫",
  onboardingThemeMidnight: "午夜蓝",
  onboardingThemeSepia: "暖褐纸",
  onboardingThemeRose: "玫瑰石英",
  onboardingThemeNord: "北欧霜蓝",
  onboardingThemeTokyoNight: "东京夜色",
  onboardingThemeGruvbox: "复古暖棕",
  onboardingThemeCatppuccin: "摩卡卡布奇诺",
  onboardingThemeSolarized: "日晒浅色",
  onboardingThemeEverforest: "常青松林",
  onboardingStepVaultTourTitle: "认识你的 Vault 知识库",
  onboardingStepVaultTourBody:
    "Vault 可以把电脑里不同文件夹的笔记和资料汇总到一起，无需移动或复制原文件。",
  onboardingVaultBulletCentralized:
    "直接关联现有文件夹，原有目录结构保持原样，不打乱你的文件存放习惯。",
  onboardingVaultBulletEvidence:
    "AI 回答会直接附带原文出处与页码定位，方便你随时点击核对原始资料。",
  onboardingVaultBulletSandbox:
    "你的笔记与资料默认保存在本地设备，所有扩展插件与工具都受明确的权限保护。",
  onboardingStepFinishTitle: "一切准备就绪",
  onboardingStepFinishBody:
    "你可以从一个清爽的空白工作区开始，选择本地文件夹，或创建一个包含示例笔记的快速体验 Vault。",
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
