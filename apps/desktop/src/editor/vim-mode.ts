import {
  findClusterBreak,
  Prec,
  type Extension,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { verifyVimActivationCommand } from "@kveria/core";

/** Active Vim preview modal state. */
export type VimMode = "disabled" | "normal" | "insert" | "command";

/** Immutable Vim preview state snapshot exposed to UI and tests. */
export interface VimPreviewState {
  readonly enabled: boolean;
  readonly mode: VimMode;
  readonly commandBuffer: string;
  readonly pendingOperator: "d" | null;
  readonly lastError: string | null;
}

/** Result produced by a single pure Vim state transition. */
export interface VimStepResult {
  readonly state: VimPreviewState;
  readonly handled: boolean;
  readonly transaction?: TransactionSpec;
  readonly toggledEnabled?: boolean;
}

/** Options configuring `createVimPreviewExtension`. */
export interface VimPreviewExtensionOptions {
  readonly enabled?: boolean;
  readonly onStatusChange?: (status: VimPreviewState) => void;
  readonly onToggleVim?: (enabled: boolean) => void;
}

/**
 * Creates the initial Vim preview state. Vim modal editing is strictly
 * disabled (`enabled: false`, `mode: "disabled"`) by default.
 *
 * @param enabled Whether opt-in Vim preview is currently active.
 * @returns Initial `VimPreviewState`.
 */
export function createInitialVimState(enabled = false): VimPreviewState {
  return {
    enabled,
    mode: enabled ? "normal" : "disabled",
    commandBuffer: "",
    pendingOperator: null,
    lastError: null,
  };
}

/**
 * Validates and executes an Obsidian-style ex-command (`:vim on`, `:vim off`,
 * `:set vim`, `:set novim`) via `@kveria/core`'s `verifyVimActivationCommand`.
 *
 * @param prev Current Vim state.
 * @param rawCommand Ex-command entered by the user.
 * @returns Transition result indicating whether Vim state toggled.
 */
export function executeVimExCommand(
  prev: VimPreviewState,
  rawCommand: string,
): VimStepResult {
  const parsed = verifyVimActivationCommand(rawCommand);
  if (!parsed.accepted || parsed.enableVim === undefined) {
    return {
      handled: true,
      state: {
        ...prev,
        mode: prev.enabled ? "normal" : "disabled",
        commandBuffer: "",
        pendingOperator: null,
        lastError: rawCommand.trim(),
      },
    };
  }
  const nextEnabled = parsed.enableVim;
  return {
    handled: true,
    toggledEnabled: nextEnabled,
    state: {
      enabled: nextEnabled,
      mode: nextEnabled ? "normal" : "disabled",
      commandBuffer: "",
      pendingOperator: null,
      lastError: null,
    },
  };
}

function moveWordForward(doc: Text, head: number): number {
  const text = doc.toString();
  let pos = head;
  if (pos >= text.length) {
    return text.length;
  }
  const isWordChar = (ch: string): boolean => /[\w\u4e00-\u9fff]/.test(ch);
  const current = text[pos] ?? "";
  if (isWordChar(current)) {
    while (pos < text.length && isWordChar(text[pos] ?? "")) {
      pos += 1;
    }
  } else if (!/\s/.test(current)) {
    while (
      pos < text.length &&
      !isWordChar(text[pos] ?? "") &&
      !/\s/.test(text[pos] ?? "")
    ) {
      pos += 1;
    }
  }
  while (pos < text.length && /\s/.test(text[pos] ?? "")) {
    pos += 1;
  }
  return pos;
}

function moveWordBackward(doc: Text, head: number): number {
  const text = doc.toString();
  let pos = Math.min(head, text.length);
  if (pos <= 0) {
    return 0;
  }
  pos -= 1;
  while (pos > 0 && /\s/.test(text[pos] ?? "")) {
    pos -= 1;
  }
  const isWordChar = (ch: string): boolean => /[\w\u4e00-\u9fff]/.test(ch);
  if (isWordChar(text[pos] ?? "")) {
    while (pos > 0 && isWordChar(text[pos - 1] ?? "")) {
      pos -= 1;
    }
  } else {
    while (
      pos > 0 &&
      !isWordChar(text[pos - 1] ?? "") &&
      !/\s/.test(text[pos - 1] ?? "")
    ) {
      pos -= 1;
    }
  }
  return pos;
}

function clampLineOffsetToValidUtf16Boundary(
  lineText: string,
  relOffset: number,
): number {
  const clamped = Math.max(0, Math.min(relOffset, lineText.length));
  if (clamped > 0 && clamped < lineText.length) {
    const code = lineText.charCodeAt(clamped);
    const prevCode = lineText.charCodeAt(clamped - 1);
    if (
      code >= 0xdc00 &&
      code <= 0xdfff &&
      prevCode >= 0xd800 &&
      prevCode <= 0xdbff
    ) {
      return clamped - 1;
    }
  }
  return clamped;
}

function deleteCurrentLine(doc: Text, head: number): TransactionSpec {
  const line = doc.lineAt(head);
  if (doc.lines === 1) {
    return {
      changes: { from: 0, to: doc.length, insert: "" },
      selection: { anchor: 0 },
    };
  }
  if (line.number < doc.lines) {
    const nextLine = doc.line(line.number + 1);
    return {
      changes: { from: line.from, to: nextLine.from, insert: "" },
      selection: { anchor: line.from },
    };
  }
  const prevLine = doc.line(line.number - 1);
  return {
    changes: { from: prevLine.to, to: line.to, insert: "" },
    selection: { anchor: prevLine.from },
  };
}

function reduceNormalKey(
  prev: VimPreviewState,
  key: string,
  doc: Text,
  head: number,
): VimStepResult {
  const line = doc.lineAt(head);
  const lineText = doc.sliceString(line.from, line.to);
  const relOffset = head - line.from;

  if (key === "Escape") {
    return {
      handled: true,
      state: { ...prev, pendingOperator: null, lastError: null },
    };
  }

  if (prev.pendingOperator === "d") {
    if (key === "d") {
      return {
        handled: true,
        state: { ...prev, pendingOperator: null, lastError: null },
        transaction: deleteCurrentLine(doc, head),
      };
    }
    return {
      handled: true,
      state: { ...prev, pendingOperator: null },
    };
  }

  switch (key) {
    case ":":
      return {
        handled: true,
        state: {
          ...prev,
          mode: "command",
          commandBuffer: ":",
          pendingOperator: null,
          lastError: null,
        },
      };
    case "i":
      return {
        handled: true,
        state: {
          ...prev,
          mode: "insert",
          pendingOperator: null,
          lastError: null,
        },
      };
    case "a": {
      const nextRel =
        head < line.to
          ? findClusterBreak(lineText, relOffset, true)
          : relOffset;
      const nextHead = line.from + nextRel;
      return {
        handled: true,
        state: {
          ...prev,
          mode: "insert",
          pendingOperator: null,
          lastError: null,
        },
        transaction:
          nextHead !== head ? { selection: { anchor: nextHead } } : undefined,
      };
    }
    case "o":
      return {
        handled: true,
        state: {
          ...prev,
          mode: "insert",
          pendingOperator: null,
          lastError: null,
        },
        transaction: {
          changes: { from: line.to, to: line.to, insert: "\n" },
          selection: { anchor: line.to + 1 },
        },
      };
    case "h": {
      const nextRel =
        head > line.from
          ? findClusterBreak(lineText, relOffset, false)
          : relOffset;
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: line.from + nextRel } },
      };
    }
    case "l": {
      const nextRel =
        head < line.to
          ? findClusterBreak(lineText, relOffset, true)
          : relOffset;
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: line.from + nextRel } },
      };
    }
    case "j": {
      if (line.number >= doc.lines) {
        return { handled: true, state: prev };
      }
      const nextLine = doc.line(line.number + 1);
      const nextLineText = doc.sliceString(nextLine.from, nextLine.to);
      const nextHead =
        nextLine.from +
        clampLineOffsetToValidUtf16Boundary(nextLineText, relOffset);
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: nextHead } },
      };
    }
    case "k": {
      if (line.number <= 1) {
        return { handled: true, state: prev };
      }
      const prevLine = doc.line(line.number - 1);
      const prevLineText = doc.sliceString(prevLine.from, prevLine.to);
      const nextHead =
        prevLine.from +
        clampLineOffsetToValidUtf16Boundary(prevLineText, relOffset);
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: nextHead } },
      };
    }
    case "0":
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: line.from } },
      };
    case "$":
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: line.to } },
      };
    case "w":
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: moveWordForward(doc, head) } },
      };
    case "b":
      return {
        handled: true,
        state: prev,
        transaction: { selection: { anchor: moveWordBackward(doc, head) } },
      };
    case "x": {
      if (head >= line.to) {
        return { handled: true, state: prev };
      }
      const nextRel = findClusterBreak(lineText, relOffset, true);
      return {
        handled: true,
        state: prev,
        transaction: {
          changes: { from: head, to: line.from + nextRel, insert: "" },
          selection: { anchor: head },
        },
      };
    }
    case "d":
      return {
        handled: true,
        state: { ...prev, pendingOperator: "d" },
      };
    default:
      return {
        handled: key.length === 1,
        state: prev,
      };
  }
}

function reduceCommandKey(prev: VimPreviewState, key: string): VimStepResult {
  if (key === "Escape") {
    return {
      handled: true,
      state: {
        ...prev,
        mode: prev.enabled ? "normal" : "disabled",
        commandBuffer: "",
        pendingOperator: null,
      },
    };
  }
  if (key === "Enter") {
    return executeVimExCommand(prev, prev.commandBuffer);
  }
  if (key === "Backspace") {
    const sliced = prev.commandBuffer.slice(0, -1);
    if (sliced.length === 0) {
      return {
        handled: true,
        state: {
          ...prev,
          mode: prev.enabled ? "normal" : "disabled",
          commandBuffer: "",
        },
      };
    }
    return {
      handled: true,
      state: { ...prev, commandBuffer: sliced },
    };
  }
  if (key.length === 1) {
    return {
      handled: true,
      state: { ...prev, commandBuffer: prev.commandBuffer + key },
    };
  }
  return { handled: true, state: prev };
}

/**
 * Pure state-machine step function handling a single keyboard event inside
 * Kveria's opt-in Vim preview. Returns `{ handled: false }` whenever Vim is
 * disabled so standard typing is never hijacked.
 *
 * @param prev Current Vim preview state.
 * @param key KeyboardEvent `key` token.
 * @param doc Current CodeMirror `Text` document.
 * @param head Current caret UTF-16 offset.
 * @returns Transition result with optional CodeMirror `TransactionSpec`.
 */
export function reduceVimKey(
  prev: VimPreviewState,
  key: string,
  doc: Text,
  head: number,
): VimStepResult {
  if (!prev.enabled || prev.mode === "disabled") {
    return { handled: false, state: prev };
  }
  if (prev.mode === "insert") {
    if (key === "Escape") {
      return {
        handled: true,
        state: {
          ...prev,
          mode: "normal",
          pendingOperator: null,
          lastError: null,
        },
      };
    }
    return { handled: false, state: prev };
  }
  if (prev.mode === "command") {
    return reduceCommandKey(prev, key);
  }
  return reduceNormalKey(prev, key, doc, head);
}

/**
 * Creates a CodeMirror 6 extension providing opt-in Vim modal navigation and
 * editing (`h`, `j`, `k`, `l`, `w`, `b`, `0`, `$`, `i`, `a`, `o`, `Escape`,
 * `x`, `dd`, and `:vim on` / `:vim off` / `:set vim` / `:set novim`).
 * Strictly disabled by default (`enabled: false`) so normal typing is unaffected.
 *
 * @param options Initial enabled flag and status/toggle callbacks.
 * @returns CodeMirror 6 extension.
 */
export function createVimPreviewExtension(
  options: VimPreviewExtensionOptions = {},
): Extension {
  let state = createInitialVimState(options.enabled ?? false);

  return Prec.high(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (!state.enabled) {
          return false;
        }
        if (event.ctrlKey || event.metaKey || event.altKey) {
          return false;
        }

        const head = view.state.selection.main.head;
        const result = reduceVimKey(state, event.key, view.state.doc, head);
        if (!result.handled) {
          return false;
        }

        event.preventDefault();
        state = result.state;
        if (result.transaction !== undefined) {
          view.dispatch(result.transaction);
        }
        options.onStatusChange?.(state);
        if (result.toggledEnabled !== undefined) {
          options.onToggleVim?.(result.toggledEnabled);
        }
        return true;
      },
    }),
  );
}
