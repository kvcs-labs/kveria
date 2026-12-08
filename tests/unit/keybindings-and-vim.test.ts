import { describe, expect, test } from "bun:test";
import {
  DEFAULT_KEYBINDINGS,
  detectKeybindingConflicts,
  normalizeChord,
  resolveKeybindings,
  verifyVimActivationCommand,
} from "@kveria/core";

describe("Keybindings, Conflict Detection & Vim Preview", () => {
  test("normalizes shortcut chords deterministically", () => {
    expect(normalizeChord("shift + mod + p")).toBe("Mod+Shift+P");
    expect(normalizeChord("alt+ctrl+k")).toBe("Ctrl+Alt+K");
  });

  test("built-in default keymap has zero conflicts", () => {
    expect(detectKeybindingConflicts(DEFAULT_KEYBINDINGS)).toEqual([]);
  });

  test("detects user override collisions with exact command IDs", () => {
    const resolved = resolveKeybindings({
      "workbench.quickOpen": "Mod+Shift+P",
    });
    const conflicts = detectKeybindingConflicts(resolved);
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts[0]?.primaryCommandId).toBe("workbench.commandPalette");
    expect(conflicts[0]?.conflictingCommandId).toBe("workbench.quickOpen");
  });

  test("enforces explicit ex-command syntax for Vim preview toggle", () => {
    expect(verifyVimActivationCommand("vim")).toEqual({
      accepted: false,
      normalizedCommand: "vim",
    });
    expect(verifyVimActivationCommand(" :vim   on ")).toEqual({
      accepted: true,
      enableVim: true,
      normalizedCommand: ":vim on",
    });
    expect(verifyVimActivationCommand(":set novim")).toEqual({
      accepted: true,
      enableVim: false,
      normalizedCommand: ":set novim",
    });
  });
});
