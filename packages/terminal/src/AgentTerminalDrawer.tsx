import { useEffect, useRef, useState } from "react";
import type { LocaleId, ThemeMode } from "@kveria/core";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type IDisposable, type ITheme } from "@xterm/xterm";
import {
  createCspSafeXtermDocument,
  type CspSafeXtermDocumentHandle,
} from "./csp-document-proxy.ts";
import { getTerminalTranslations } from "./i18n.ts";
import type { OpenPtySessionInput, PtySessionRecord } from "./types.ts";

/** Props accepted by `AgentTerminalDrawer`. */
export interface AgentTerminalDrawerProps {
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly monoFontFamily?: string;
  readonly monoFontSizePx?: number;
  readonly capabilityApproved: boolean;
  readonly sessions: readonly PtySessionRecord[];
  readonly activeSessionId: string | null;
  readonly notice: string | null;
  readonly error: string | null;
  readonly onToggleCapabilityApproval: (approved: boolean) => void;
  readonly onStartSession: (
    input?: OpenPtySessionInput,
  ) => Promise<unknown> | void;
  readonly onSelectSession: (sessionId: string) => void;
  readonly onWriteSession: (
    sessionId: string,
    data: string,
  ) => Promise<void> | void;
  readonly onResizeSession: (
    sessionId: string,
    cols: number,
    rows: number,
  ) => Promise<void> | void;
  readonly onClearOutput: (sessionId: string) => void;
  readonly onCloseSession: (sessionId: string) => Promise<void> | void;
  readonly onHideDrawer: () => void;
  readonly onDismissBanner: () => void;
}

const XTERM_SHADOW_STYLES = `
:host {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 13rem;
}
.kveria-xterm-mount {
  width: 100%;
  height: 13rem;
  overflow: hidden;
  border-radius: 0.375rem;
}
.xterm {
  cursor: text;
  position: relative;
  user-select: none;
  height: 100%;
  padding: 0.375rem 0.5rem;
  box-sizing: border-box;
}
.xterm.focus,
.xterm:focus {
  outline: none;
}
.xterm .xterm-helpers {
  position: absolute;
  top: 0;
  z-index: 5;
}
.xterm .xterm-helper-textarea {
  padding: 0;
  border: 0;
  margin: 0;
  position: absolute;
  opacity: 0;
  left: -9999em;
  top: 0;
  width: 0;
  height: 0;
  z-index: -5;
  white-space: nowrap;
  overflow: hidden;
  resize: none;
}
.xterm .xterm-viewport {
  overflow-y: auto;
  cursor: default;
  position: absolute;
  inset: 0;
}
.xterm .xterm-screen {
  position: relative;
}
.xterm .xterm-screen canvas {
  position: absolute;
  left: 0;
  top: 0;
}
.xterm-char-measure-element {
  display: inline-block;
  visibility: hidden;
  position: absolute;
  top: 0;
  left: -9999em;
  line-height: normal;
}
.xterm .xterm-accessibility:not(.debug),
.xterm .xterm-message {
  position: absolute;
  inset: 0;
  z-index: 10;
  color: transparent;
  pointer-events: none;
}
.xterm .xterm-accessibility-tree {
  font-family: var(--kveria-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  user-select: text;
  white-space: pre;
}
.xterm .live-region {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  overflow: hidden;
}
`;

const DARK_TERMINAL_THEMES: ReadonlySet<ThemeMode> = new Set<ThemeMode>([
  "dark",
  "obsidian",
  "midnight",
  "nord",
  "tokyo-night",
  "gruvbox",
  "catppuccin",
  "everforest",
]);

function resolveXtermTheme(theme: ThemeMode): ITheme {
  const prefersDark =
    DARK_TERMINAL_THEMES.has(theme) ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches === true);

  if (prefersDark) {
    return {
      background: "#151821",
      foreground: "#eef2f7",
      cursor: "#6aa9ff",
      cursorAccent: "#151821",
      selectionBackground: "rgba(106, 169, 255, 0.28)",
    };
  }
  return {
    background: "#f7f8fb",
    foreground: "#1c2331",
    cursor: "#2463eb",
    cursorAccent: "#f7f8fb",
    selectionBackground: "rgba(36, 99, 235, 0.2)",
  };
}

function resolveMonoFontConfig(
  propFamily?: string,
  propSizePx?: number,
): { readonly fontFamily: string; readonly fontSize: number } {
  let fontFamily =
    propFamily?.trim() || "ui-monospace, SFMono-Regular, Menlo, monospace";
  let fontSize =
    propSizePx !== undefined && Number.isFinite(propSizePx)
      ? Math.max(10, Math.min(28, Math.round(propSizePx)))
      : 12;

  if (typeof window !== "undefined" && typeof getComputedStyle === "function") {
    const computed = getComputedStyle(document.documentElement);
    const cssFamily = computed.getPropertyValue("--kveria-font-mono").trim();
    if (propFamily === undefined && cssFamily.length > 0) {
      fontFamily = cssFamily;
    }
    const cssSizeRaw = computed
      .getPropertyValue("--kveria-font-mono-size")
      .trim();
    if (propSizePx === undefined && cssSizeRaw.length > 0) {
      const parsed = Number.parseFloat(cssSizeRaw);
      if (Number.isFinite(parsed)) {
        fontSize = Math.max(10, Math.min(28, Math.round(parsed)));
      }
    }
  }
  return { fontFamily, fontSize };
}

/**
 * Collapsible Layer-2 Agent PTY Multiplexer drawer rendered inside a CSP-safe
 * `ShadowRoot` with `adoptedStyleSheets` and gated behind explicit `pty:spawn`
 * capability approval.
 *
 * @param props Drawer state, session list, and IPC action callbacks.
 * @returns Accessible React 19 terminal multiplexer section.
 */
export function AgentTerminalDrawer({
  locale,
  theme,
  monoFontFamily,
  monoFontSizePx,
  capabilityApproved,
  sessions,
  activeSessionId,
  notice,
  error,
  onToggleCapabilityApproval,
  onStartSession,
  onSelectSession,
  onWriteSession,
  onResizeSession,
  onClearOutput,
  onCloseSession,
  onHideDrawer,
  onDismissBanner,
}: AgentTerminalDrawerProps) {
  const t = getTerminalTranslations(locale);
  const [commandInput, setCommandInput] = useState("sh");

  const shadowHostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const mountedSessionIdRef = useRef<string | null>(null);
  const writtenLengthRef = useRef<Map<string, number>>(new Map());

  const activeSession =
    sessions.find((session) => session.sessionId === activeSessionId) ??
    sessions[0] ??
    null;
  const hasActiveSession = activeSession !== null;
  const currentSessionId = activeSession?.sessionId ?? null;
  const currentOutputBuffer = activeSession?.outputBuffer ?? "";
  const initialThemeRef = useRef(theme);
  const initialFontRef = useRef({ monoFontFamily, monoFontSizePx });
  if (!hasActiveSession) {
    initialThemeRef.current = theme;
    initialFontRef.current = { monoFontFamily, monoFontSizePx };
  }

  const callbacksRef = useRef({
    activeSessionId: currentSessionId,
    onWriteSession,
    onResizeSession,
  });
  callbacksRef.current = {
    activeSessionId: currentSessionId,
    onWriteSession,
    onResizeSession,
  };

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      shadowHostRef.current === null ||
      !hasActiveSession
    ) {
      return;
    }

    const host = shadowHostRef.current;
    const shadowRoot =
      typeof host.attachShadow === "function"
        ? (host.shadowRoot ?? host.attachShadow({ mode: "open" }))
        : null;

    if (
      shadowRoot !== null &&
      typeof CSSStyleSheet !== "undefined" &&
      "adoptedStyleSheets" in shadowRoot
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(XTERM_SHADOW_STYLES);
      shadowRoot.adoptedStyleSheets = [sheet];
    }

    const mountContainer = document.createElement("div");
    mountContainer.className = "kveria-xterm-mount";
    if (shadowRoot !== null) {
      shadowRoot.replaceChildren(mountContainer);
    } else {
      host.replaceChildren(mountContainer);
    }

    let cspDoc: CspSafeXtermDocumentHandle | null = null;
    if (shadowRoot !== null) {
      cspDoc = createCspSafeXtermDocument(document, shadowRoot);
    }

    const initialFont = resolveMonoFontConfig(
      initialFontRef.current.monoFontFamily,
      initialFontRef.current.monoFontSizePx,
    );

    const terminal = new Terminal({
      allowProposedApi: false,
      convertEol: true,
      cursorBlink: false,
      ...(cspDoc !== null ? { documentOverride: cspDoc.documentProxy } : {}),
      fontFamily: initialFont.fontFamily,
      fontSize: initialFont.fontSize,
      scrollback: 2000,
      theme: resolveXtermTheme(initialThemeRef.current),
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    if (cspDoc !== null) {
      cspDoc.runWithScopedCreateElement(() => {
        terminal.open(mountContainer);
      });
    } else {
      terminal.open(mountContainer);
    }

    try {
      fitAddon.fit();
    } catch {
      // Ignore fit calls when container lacks layout dimensions in headless DOM.
    }

    const disposables: IDisposable[] = [
      terminal.onData((data) => {
        const currentId = callbacksRef.current.activeSessionId;
        if (currentId !== null) {
          void callbacksRef.current.onWriteSession(currentId, data);
        }
      }),
      terminal.onResize(({ cols, rows }) => {
        const currentId = callbacksRef.current.activeSessionId;
        if (currentId !== null) {
          void callbacksRef.current.onResizeSession(currentId, cols, rows);
        }
      }),
    ];

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        try {
          fitAddon.fit();
        } catch {
          // Ignore resize failures during unmount.
        }
      });
      resizeObserver.observe(host);
    }

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    mountedSessionIdRef.current = null;

    return () => {
      resizeObserver?.disconnect();
      for (const disposable of disposables) {
        disposable.dispose();
      }
      terminal.dispose();
      cspDoc?.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      mountedSessionIdRef.current = null;
    };
  }, [hasActiveSession]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal === null) {
      return;
    }
    terminal.options.theme = resolveXtermTheme(theme);
  }, [theme]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal === null) {
      return;
    }
    const fontConfig = resolveMonoFontConfig(monoFontFamily, monoFontSizePx);
    terminal.options.fontFamily = fontConfig.fontFamily;
    terminal.options.fontSize = fontConfig.fontSize;
    try {
      fitAddonRef.current?.fit();
    } catch {
      // Ignore layout error in headless environments.
    }
  }, [monoFontFamily, monoFontSizePx]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal === null || currentSessionId === null) {
      return;
    }

    if (mountedSessionIdRef.current !== currentSessionId) {
      mountedSessionIdRef.current = currentSessionId;
      terminal.reset();
      if (currentOutputBuffer.length > 0) {
        terminal.write(currentOutputBuffer);
      }
      writtenLengthRef.current.set(
        currentSessionId,
        currentOutputBuffer.length,
      );
      return;
    }

    const prevLen = writtenLengthRef.current.get(currentSessionId) ?? 0;
    if (currentOutputBuffer.length < prevLen) {
      terminal.reset();
      if (currentOutputBuffer.length > 0) {
        terminal.write(currentOutputBuffer);
      }
      writtenLengthRef.current.set(
        currentSessionId,
        currentOutputBuffer.length,
      );
      return;
    }

    if (currentOutputBuffer.length > prevLen) {
      terminal.write(currentOutputBuffer.slice(prevLen));
      writtenLengthRef.current.set(
        currentSessionId,
        currentOutputBuffer.length,
      );
    }
  }, [currentSessionId, currentOutputBuffer]);

  useEffect(() => {
    const activeIds = new Set(sessions.map((session) => session.sessionId));
    for (const id of writtenLengthRef.current.keys()) {
      if (!activeIds.has(id)) {
        writtenLengthRef.current.delete(id);
      }
    }
  }, [sessions]);

  const handleClearActiveSession = (): void => {
    if (activeSession === null) {
      return;
    }
    terminalRef.current?.clear();
    writtenLengthRef.current.set(activeSession.sessionId, 0);
    onClearOutput(activeSession.sessionId);
  };

  const handleStartSession = (): void => {
    const trimmed = commandInput.trim();
    const fitDims = fitAddonRef.current?.proposeDimensions();
    void onStartSession({
      command: trimmed.length > 0 ? trimmed : "sh",
      ...(fitDims !== undefined
        ? {
            cols: Math.max(20, Math.min(400, fitDims.cols)),
            rows: Math.max(5, Math.min(120, fitDims.rows)),
          }
        : {}),
    });
  };

  return (
    <section
      data-testid="kveria-agent-terminal-drawer"
      aria-label={t.drawerRegionLabel}
      className="kveria-terminal-drawer kveria-card mt-4 space-y-3 p-3 text-xs"
      style={{
        backgroundColor: "var(--surface-panel)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{t.drawerHeading}</h2>
          <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>
            {t.drawerSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="kveria-terminal-capability-badge"
            data-approved={capabilityApproved ? "true" : "false"}
            className="kveria-terminal-status-badge rounded border px-2 py-1 font-medium"
          >
            {capabilityApproved
              ? t.capabilityPostureUnlocked
              : t.capabilityPostureLocked}
          </span>
          <button
            type="button"
            data-testid="kveria-terminal-approve-toggle"
            aria-pressed={capabilityApproved}
            aria-description={t.capabilityToggleAriaLabel}
            onClick={() => onToggleCapabilityApproval(!capabilityApproved)}
            className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-medium"
            style={{
              borderColor: capabilityApproved
                ? "var(--status-success)"
                : "var(--border-subtle)",
            }}
          >
            {capabilityApproved
              ? t.capabilityLockButton
              : t.capabilityApproveButton}
          </button>
          <button
            type="button"
            data-testid="kveria-terminal-hide-button"
            onClick={onHideDrawer}
            className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-medium"
          >
            {t.hideDrawerButton}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="kveria-terminal-command-input" className="sr-only">
          {t.commandInputLabel}
        </label>
        <input
          id="kveria-terminal-command-input"
          type="text"
          value={commandInput}
          onChange={(event) => setCommandInput(event.target.value)}
          placeholder={t.commandInputPlaceholder}
          className="min-h-6 w-40 rounded border px-2 py-1 font-mono text-xs"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        />
        <button
          type="button"
          data-testid="kveria-terminal-start-button"
          onClick={handleStartSession}
          className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-semibold"
          style={{ borderColor: "var(--accent-primary)" }}
        >
          {t.startSessionButton}
        </button>
        <button
          type="button"
          data-testid="kveria-terminal-clear-button"
          disabled={activeSession === null}
          onClick={handleClearActiveSession}
          className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-medium disabled:opacity-50"
        >
          {t.clearButton}
        </button>
        <button
          type="button"
          data-testid="kveria-terminal-close-button"
          disabled={activeSession === null}
          onClick={() => {
            if (activeSession !== null) {
              void onCloseSession(activeSession.sessionId);
            }
          }}
          className="kveria-btn min-h-6 min-w-6 px-2.5 py-1 font-medium disabled:opacity-50"
        >
          {t.closeSessionButton}
        </button>
      </div>

      {(error !== null || notice !== null) && (
        <div
          role={error !== null ? "alert" : "status"}
          data-testid="kveria-terminal-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor:
              error !== null ? "var(--status-danger)" : "var(--status-success)",
          }}
        >
          <span>{error ?? notice}</span>
          <button
            type="button"
            onClick={onDismissBanner}
            className="kveria-btn min-h-6 min-w-6 px-2 py-0.5 text-[11px]"
          >
            {t.dismissNoticeButton}
          </button>
        </div>
      )}

      {sessions.length > 0 && (
        <div
          role="tablist"
          aria-label={t.sessionTabListLabel}
          className="flex flex-wrap gap-1.5 border-b pb-2"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          {sessions.map((session, index) => {
            const isSelected = activeSession?.sessionId === session.sessionId;
            const statusText =
              session.status === "active"
                ? t.sessionStatusActive
                : `${t.sessionStatusExited}${session.exitCode !== undefined ? ` (${session.exitCode})` : ""}`;
            return (
              <button
                key={session.sessionId}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-label={`${t.sessionTabPrefix} ${index + 1}: ${session.title} (${statusText})`}
                onClick={() => onSelectSession(session.sessionId)}
                className="min-h-6 min-w-6 rounded border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: isSelected
                    ? "var(--surface-elevated)"
                    : "transparent",
                  borderColor: isSelected
                    ? "var(--accent-primary)"
                    : "var(--border-subtle)",
                }}
              >
                {session.title} · {statusText}
              </button>
            );
          })}
        </div>
      )}

      {activeSession === null ? (
        <div
          data-testid="kveria-terminal-empty"
          className="rounded border p-4 text-center"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div className="font-semibold">{t.emptyStateTitle}</div>
          <p className="mt-1" style={{ color: "var(--text-muted)" }}>
            {capabilityApproved
              ? t.emptyStateUnlockedBody
              : t.emptyStateLockedBody}
          </p>
        </div>
      ) : (
        <div
          ref={shadowHostRef}
          role="region"
          data-testid="kveria-terminal-viewport"
          aria-label={t.terminalSurfaceLabel}
          className="kveria-terminal-viewport rounded border"
          style={{
            backgroundColor: "var(--surface-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {typeof window === "undefined" && (
            <pre
              data-testid="kveria-terminal-ssr"
              className="min-h-32 whitespace-pre-wrap p-3 font-mono text-xs"
            >
              {activeSession.outputBuffer.length > 0
                ? activeSession.outputBuffer
                : t.ssrEmptyFallback}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
