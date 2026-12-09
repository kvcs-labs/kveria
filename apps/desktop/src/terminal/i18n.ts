import type { LocaleId } from "@kveria/core";

/** Complete bilingual UI copy catalog for `AgentTerminalDrawer`. */
export interface TerminalTranslationCatalog {
  readonly drawerRegionLabel: string;
  readonly drawerHeading: string;
  readonly drawerSubtitle: string;
  readonly capabilityPostureLocked: string;
  readonly capabilityPostureUnlocked: string;
  readonly capabilityApproveButton: string;
  readonly capabilityLockButton: string;
  readonly capabilityToggleAriaLabel: string;
  readonly startSessionButton: string;
  readonly clearButton: string;
  readonly closeSessionButton: string;
  readonly hideDrawerButton: string;
  readonly sessionTabListLabel: string;
  readonly sessionTabPrefix: string;
  readonly sessionStatusActive: string;
  readonly sessionStatusExited: string;
  readonly emptyStateTitle: string;
  readonly emptyStateLockedBody: string;
  readonly emptyStateUnlockedBody: string;
  readonly errorApprovalRequired: string;
  readonly errorCapabilityDenied: string;
  readonly errorHostUnavailable: string;
  readonly errorLimitExceeded: string;
  readonly errorSessionNotFound: string;
  readonly dismissNoticeButton: string;
  readonly commandInputLabel: string;
  readonly commandInputPlaceholder: string;
  readonly terminalSurfaceLabel: string;
  readonly ssrEmptyFallback: string;
}

/** Explicit `en` / `zh-CN` dictionary with 100% key parity for Agent PTY UX. */
export const TERMINAL_I18N_DICTIONARY: Readonly<
  Record<LocaleId, TerminalTranslationCatalog>
> = {
  en: {
    drawerRegionLabel: "Agent Terminal Multiplexer Drawer",
    drawerHeading: "Agent Terminal Multiplexer (xterm.js + node-pty)",
    drawerSubtitle:
      "Inspect live peer agents, CarryCtx worktrees, and capability-gated shell streams.",
    capabilityPostureLocked: "Locked — Explicit Approval Required",
    capabilityPostureUnlocked: "Unlocked (pty:spawn)",
    capabilityApproveButton: "Approve pty:spawn",
    capabilityLockButton: "Lock pty:spawn",
    capabilityToggleAriaLabel: "Toggle Layer-2 pty:spawn capability approval",
    startSessionButton: "Start Session",
    clearButton: "Clear",
    closeSessionButton: "Close Session",
    hideDrawerButton: "Hide Drawer",
    sessionTabListLabel: "Active PTY Sessions",
    sessionTabPrefix: "Terminal Session",
    sessionStatusActive: "Active",
    sessionStatusExited: "Exited",
    emptyStateTitle: "No Active Terminal Sessions",
    emptyStateLockedBody:
      "Layer-2 PTY spawning is locked by default. Approve pty:spawn to attach an interactive shell or agent session.",
    emptyStateUnlockedBody:
      "pty:spawn is approved. Start a bounded session to stream output via xterm.js.",
    errorApprovalRequired:
      "Fail-closed: explicit pty:spawn capability approval is required before launching a PTY session.",
    errorCapabilityDenied:
      "PTY capability pty:spawn was denied by the 6-layer security lattice.",
    errorHostUnavailable:
      "Electron PTY host bridge is unavailable in this preview context.",
    errorLimitExceeded:
      "Maximum concurrent PTY sessions (8) reached. Close a session before starting another.",
    errorSessionNotFound: "Selected PTY session is no longer active.",
    dismissNoticeButton: "Dismiss",
    commandInputLabel: "Shell or agent command",
    commandInputPlaceholder: "sh",
    terminalSurfaceLabel: "Interactive xterm.js terminal viewport",
    ssrEmptyFallback:
      "Terminal viewport initializes in interactive desktop renderer.",
  },
  "zh-CN": {
    drawerRegionLabel: "Agent 多路终端面板",
    drawerHeading: "Agent 多路终端 (xterm.js + node-pty)",
    drawerSubtitle:
      "实时观察并行 Agent 状态、CarryCtx 工作树与受能力格约束的终端输出。",
    capabilityPostureLocked: "已锁定 — 需显式授权 pty:spawn",
    capabilityPostureUnlocked: "已解锁 (pty:spawn)",
    capabilityApproveButton: "授权 pty:spawn",
    capabilityLockButton: "锁定 pty:spawn",
    capabilityToggleAriaLabel: "切换 Layer-2 pty:spawn 能力授权状态",
    startSessionButton: "新建会话",
    clearButton: "清空输出",
    closeSessionButton: "关闭会话",
    hideDrawerButton: "隐藏面板",
    sessionTabListLabel: "活跃 PTY 会话列表",
    sessionTabPrefix: "终端会话",
    sessionStatusActive: "运行中",
    sessionStatusExited: "已退出",
    emptyStateTitle: "暂无活跃终端会话",
    emptyStateLockedBody:
      "Layer-2 终端会话默认处于锁定状态。请先授权 pty:spawn 以启动受控终端或 Agent 会话。",
    emptyStateUnlockedBody:
      "pty:spawn 已授权。点击“新建会话”即可通过 xterm.js 接收受控终端输出。",
    errorApprovalRequired:
      "安全拦截：启动 PTY 会话前必须显式授权 pty:spawn 能力。",
    errorCapabilityDenied: "六层权限格已拒绝 pty:spawn 终端创建请求。",
    errorHostUnavailable: "当前预览上下文未连接 Electron PTY 宿主桥接。",
    errorLimitExceeded:
      "已达到最大并发 PTY 会话上限 (8)。请先关闭已有会话后再试。",
    errorSessionNotFound: "所选 PTY 会话已关闭或不存在。",
    dismissNoticeButton: "关闭提示",
    commandInputLabel: "Shell 或 Agent 命令",
    commandInputPlaceholder: "sh",
    terminalSurfaceLabel: "交互式 xterm.js 终端视口",
    ssrEmptyFallback: "终端视口将在交互式桌面渲染器中初始化。",
  },
};

/**
 * Resolves the bilingual translation catalog for `AgentTerminalDrawer`.
 *
 * @param locale Active UI locale identifier (`"en"` or `"zh-CN"`).
 * @returns Localized `TerminalTranslationCatalog`.
 */
export function getTerminalTranslations(
  locale: LocaleId,
): TerminalTranslationCatalog {
  return TERMINAL_I18N_DICTIONARY[locale] ?? TERMINAL_I18N_DICTIONARY.en;
}
