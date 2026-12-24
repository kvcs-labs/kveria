import { getTerminalTranslations } from "@kveria/terminal";
import type { PtySessionRecord } from "@kveria/terminal";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type TerminalSlice = Pick<
  WorkbenchState,
  | "toggleAgentTerminal"
  | "setPtyCapabilityApproved"
  | "openPtySession"
  | "selectPtySession"
  | "writePtySession"
  | "resizePtySession"
  | "closePtySession"
  | "appendPtySessionOutput"
  | "markPtySessionExited"
  | "clearPtySessionOutput"
  | "dismissPtyBanner"
>;

/**
 * Manages the Agent Terminal drawer and PTY session actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createTerminalSlice(ctx: WorkbenchSliceContext): TerminalSlice {
  const { MAX_PTY_OUTPUT_CHARS, get, getBridge, mapPtyErrorMessage, set } = ctx;
  return {
    toggleAgentTerminal: () => {
      set((prev) => ({ agentTerminalOpen: !prev.agentTerminalOpen }));
    },

    setPtyCapabilityApproved: (approved) => {
      set({
        ptyCapabilityApproved: approved,
        ptyError: null,
      });
      const bridge = getBridge();
      if (bridge?.setPtyApproval !== undefined) {
        void bridge.setPtyApproval({ approved }).catch((err: unknown) => {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        });
      }
    },

    openPtySession: async (input = {}) => {
      const state = get();
      const t = getTerminalTranslations(state.locale);
      if (!state.ptyCapabilityApproved) {
        set({
          ptyNotice: null,
          ptyError: t.errorApprovalRequired,
        });
        return null;
      }

      const bridge = getBridge();
      if (bridge?.openPty === undefined) {
        set({
          ptyNotice: null,
          ptyError: t.errorHostUnavailable,
        });
        return null;
      }

      const command = input.command?.trim() || "sh";
      const title = input.title?.trim() || command;
      try {
        if (bridge.setPtyApproval !== undefined) {
          await bridge.setPtyApproval({ approved: true });
        }
        const opened = await bridge.openPty({
          command,
          ...(input.args !== undefined ? { args: input.args } : {}),
          ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
          ...(input.cols !== undefined ? { cols: input.cols } : {}),
          ...(input.rows !== undefined ? { rows: input.rows } : {}),
          title,
        });
        const record: PtySessionRecord = {
          sessionId: opened.sessionId,
          title,
          command: opened.command,
          cwd: opened.cwd,
          cols: opened.cols,
          rows: opened.rows,
          status: "active",
          outputBuffer: "",
          pid: opened.pid,
        };
        set((prev) => ({
          ptySessions: [...prev.ptySessions, record],
          activePtySessionId: record.sessionId,
          ptyNotice: null,
          ptyError: null,
        }));
        return record;
      } catch (err: unknown) {
        set({
          ptyNotice: null,
          ptyError: mapPtyErrorMessage(err, get().locale),
        });
        return null;
      }
    },

    selectPtySession: (sessionId) => {
      const state = get();
      if (state.ptySessions.some((item) => item.sessionId === sessionId)) {
        set({ activePtySessionId: sessionId });
      }
    },

    writePtySession: async (sessionId, data) => {
      const state = get();
      const session = state.ptySessions.find(
        (item) => item.sessionId === sessionId,
      );
      if (session === undefined || session.status !== "active") {
        set({
          ptyError: getTerminalTranslations(state.locale).errorSessionNotFound,
        });
        return;
      }
      const bridge = getBridge();
      if (bridge?.writePty === undefined) {
        return;
      }
      try {
        await bridge.writePty({ sessionId, data });
      } catch (err: unknown) {
        set({ ptyError: mapPtyErrorMessage(err, get().locale) });
      }
    },

    resizePtySession: async (sessionId, cols, rows) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId ? { ...item, cols, rows } : item,
        ),
      }));
      const bridge = getBridge();
      if (bridge?.resizePty === undefined) {
        return;
      }
      try {
        await bridge.resizePty({ sessionId, cols, rows });
      } catch (err: unknown) {
        set({ ptyError: mapPtyErrorMessage(err, get().locale) });
      }
    },

    closePtySession: async (sessionId) => {
      const bridge = getBridge();
      if (bridge?.closePty !== undefined) {
        try {
          await bridge.closePty({ sessionId });
        } catch (err: unknown) {
          set({ ptyError: mapPtyErrorMessage(err, get().locale) });
        }
      }
      set((prev) => {
        const remaining = prev.ptySessions.filter(
          (item) => item.sessionId !== sessionId,
        );
        const nextActiveId =
          prev.activePtySessionId === sessionId
            ? (remaining[remaining.length - 1]?.sessionId ?? null)
            : prev.activePtySessionId;
        return {
          ptySessions: remaining,
          activePtySessionId: nextActiveId,
        };
      });
    },

    appendPtySessionOutput: (sessionId, chunk) => {
      if (chunk.length === 0) {
        return;
      }
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) => {
          if (item.sessionId !== sessionId) {
            return item;
          }
          const combined = `${item.outputBuffer}${chunk}`;
          const bounded =
            combined.length > MAX_PTY_OUTPUT_CHARS
              ? combined.slice(combined.length - MAX_PTY_OUTPUT_CHARS)
              : combined;
          return { ...item, outputBuffer: bounded };
        }),
      }));
    },

    markPtySessionExited: (sessionId, exitCode, signal) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId
            ? {
                ...item,
                status: "exited",
                exitCode,
                ...(signal !== undefined ? { signal } : {}),
              }
            : item,
        ),
      }));
    },

    clearPtySessionOutput: (sessionId) => {
      set((prev) => ({
        ptySessions: prev.ptySessions.map((item) =>
          item.sessionId === sessionId ? { ...item, outputBuffer: "" } : item,
        ),
      }));
    },

    dismissPtyBanner: () => {
      set({ ptyNotice: null, ptyError: null });
    },
  };
}
