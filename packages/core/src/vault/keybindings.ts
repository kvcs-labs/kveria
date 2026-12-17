/** Workbench context within which a keybinding chord is active. */
export type KeybindingWhen = "global" | "editor" | "vim-preview" | "terminal";

/** Single declarative keyboard shortcut binding. */
export interface KeybindingEntry {
  readonly commandId: string;
  readonly chord: string;
  readonly when: KeybindingWhen;
  readonly description: string;
}

/** Conflict record identifying two commands bound to the same chord and scope. */
export interface KeybindingConflict {
  readonly normalizedChord: string;
  readonly when: KeybindingWhen;
  readonly primaryCommandId: string;
  readonly conflictingCommandId: string;
}

/** Result of parsing an Obsidian-style Vim activation command. */
export interface VimCommandParseResult {
  readonly accepted: boolean;
  readonly enableVim?: boolean;
  readonly normalizedCommand: string;
}

/** Built-in default keyboard shortcuts inspired by VS Code and Obsidian. */
export const DEFAULT_KEYBINDINGS: readonly KeybindingEntry[] = [
  {
    commandId: "workbench.commandPalette",
    chord: "Mod+Shift+P",
    when: "global",
    description: "Open Kveria Command Palette",
  },
  {
    commandId: "workbench.quickOpen",
    chord: "Mod+P",
    when: "global",
    description: "Quick-open note or source reference",
  },
  {
    commandId: "workbench.vaultSearch",
    chord: "Mod+Shift+F",
    when: "global",
    description: "Global Vault Grep Search",
  },
  {
    commandId: "workbench.qcceSearch",
    chord: "Mod+Shift+K",
    when: "global",
    description: "Ask Vault (QCCE Evidence Search)",
  },
  {
    commandId: "workbench.toggleSidebar",
    chord: "Mod+B",
    when: "global",
    description: "Toggle Vault explorer sidebar",
  },
  {
    commandId: "workbench.toggleAgentTerminal",
    chord: "Mod+`",
    when: "global",
    description: "Toggle Agent PTY multiplexer drawer",
  },
  {
    commandId: "workbench.toggleReaderFullscreen",
    chord: "F11",
    when: "global",
    description: "Toggle fullscreen reading mode",
  },
  {
    commandId: "editor.closeActiveTab",
    chord: "Mod+W",
    when: "editor",
    description: "Close active tab",
  },
  {
    commandId: "vim.focusCommandBar",
    chord: "Mod+;",
    when: "vim-preview",
    description: "Focus Vim preview ex-command bar",
  },
  {
    commandId: "terminal.clearBuffer",
    chord: "Mod+K",
    when: "terminal",
    description: "Clear active terminal pane scrollback",
  },
] as const;

const MODIFIER_ORDER = new Map<string, number>([
  ["Mod", 0],
  ["Ctrl", 1],
  ["Alt", 2],
  ["Shift", 3],
  ["Meta", 4],
]);

/**
 * Normalizes an arbitrary shortcut chord into canonical `Mod+Alt+Shift+Key` form.
 *
 * @param chord Raw keybinding chord string (for example `"shift+mod+p"`).
 * @returns Canonicalized chord string suitable for collision checks.
 * @throws {Error} If `chord` does not contain a non-empty primary key token.
 */
export function normalizeChord(chord: string): string {
  const rawParts = chord
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (rawParts.length === 0) {
    throw new Error("Keybinding chord cannot be empty.");
  }

  const modifiers = new Set<string>();
  let keyToken = "";

  for (const part of rawParts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "cmdorctrl") {
      modifiers.add("Mod");
    } else if (lower === "ctrl" || lower === "control") {
      modifiers.add("Ctrl");
    } else if (lower === "alt" || lower === "option") {
      modifiers.add("Alt");
    } else if (lower === "shift") {
      modifiers.add("Shift");
    } else if (lower === "meta" || lower === "cmd" || lower === "super") {
      modifiers.add("Meta");
    } else {
      keyToken = part.length === 1 ? part.toUpperCase() : part;
    }
  }

  if (keyToken.length === 0) {
    throw new Error(`Keybinding chord missing key token: ${chord}`);
  }

  const sortedMods = [...modifiers].sort(
    (a, b) => (MODIFIER_ORDER.get(a) ?? 99) - (MODIFIER_ORDER.get(b) ?? 99),
  );
  return [...sortedMods, keyToken].join("+");
}

/**
 * Merges profile-level keybinding overrides onto Kveria built-in defaults.
 *
 * @param overrides Map from `commandId` to user-configured shortcut chord.
 * @returns Effective keybinding list with normalized chords.
 */
export function resolveKeybindings(
  overrides: Readonly<Record<string, string>>,
): KeybindingEntry[] {
  return DEFAULT_KEYBINDINGS.map((entry) => {
    const customChord = overrides[entry.commandId];
    return {
      ...entry,
      chord: normalizeChord(customChord ?? entry.chord),
    };
  });
}

/**
 * Detects duplicate or shadowing shortcut chords across commands in compatible scopes.
 * Global bindings conflict with any scope sharing the same normalized chord.
 *
 * Time Complexity: O(N), where N is the number of active bindings.
 * Space Complexity: O(N) for indexed lookup tables.
 *
 * @param bindings List of effective keybinding entries to inspect.
 * @returns Exact list of colliding command pairs and overlapping scopes.
 */
export function detectKeybindingConflicts(
  bindings: readonly KeybindingEntry[],
): KeybindingConflict[] {
  const byExactScope = new Map<string, string>();
  const globalByChord = new Map<string, string>();
  const nonGlobalByChord = new Map<string, KeybindingEntry[]>();
  const conflicts: KeybindingConflict[] = [];

  for (const entry of bindings) {
    const normalizedChord = normalizeChord(entry.chord);
    const scopeKey = `${entry.when}::${normalizedChord}`;
    const existingSameScope = byExactScope.get(scopeKey);
    if (
      existingSameScope !== undefined &&
      existingSameScope !== entry.commandId
    ) {
      conflicts.push({
        normalizedChord,
        when: entry.when,
        primaryCommandId: existingSameScope,
        conflictingCommandId: entry.commandId,
      });
    } else {
      byExactScope.set(scopeKey, entry.commandId);
    }

    if (entry.when === "global") {
      const priorGlobal = globalByChord.get(normalizedChord);
      if (priorGlobal === undefined) {
        globalByChord.set(normalizedChord, entry.commandId);
      }
      const priorScoped = nonGlobalByChord.get(normalizedChord) ?? [];
      for (const scoped of priorScoped) {
        if (scoped.commandId !== entry.commandId) {
          conflicts.push({
            normalizedChord,
            when: scoped.when,
            primaryCommandId: entry.commandId,
            conflictingCommandId: scoped.commandId,
          });
        }
      }
    } else {
      const globalOwner = globalByChord.get(normalizedChord);
      if (globalOwner !== undefined && globalOwner !== entry.commandId) {
        conflicts.push({
          normalizedChord,
          when: entry.when,
          primaryCommandId: globalOwner,
          conflictingCommandId: entry.commandId,
        });
      }
      const list = nonGlobalByChord.get(normalizedChord) ?? [];
      list.push(entry);
      nonGlobalByChord.set(normalizedChord, list);
    }
  }

  return conflicts;
}

/**
 * Evaluates Obsidian-style explicit ex-command activation for Vim preview mode.
 * Prevents accidental activation by requiring deliberate `:vim on`, `:set vim`,
 * `:vim off`, or `:set novim` command input.
 *
 * @param rawCommand User-entered command string.
 * @returns Parse decision indicating whether Vim modal state may change.
 */
export function verifyVimActivationCommand(
  rawCommand: string,
): VimCommandParseResult {
  const normalizedCommand = rawCommand
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (normalizedCommand === ":vim on" || normalizedCommand === ":set vim") {
    return { accepted: true, enableVim: true, normalizedCommand };
  }
  if (normalizedCommand === ":vim off" || normalizedCommand === ":set novim") {
    return { accepted: true, enableVim: false, normalizedCommand };
  }
  return { accepted: false, normalizedCommand };
}
