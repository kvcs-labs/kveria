import { describe, expect, test } from "bun:test";
import { runCli } from "../../packages/cli/src/index.ts";

describe("@kveria/cli Dispatcher", () => {
  test("prints help, version, XDG paths, and clean keymap-check", () => {
    expect(runCli(["--help"]).exitCode).toBe(0);
    expect(runCli(["--version"]).stdout.trim()).toBe("0.1.0");

    const pathsRes = runCli(["paths", "--json"], {
      XDG_CONFIG_HOME: "/tmp-xdg-cfg",
    });
    expect(pathsRes.exitCode).toBe(0);
    const parsedPaths = JSON.parse(pathsRes.stdout) as { configHome: string };
    expect(parsedPaths.configHome).toBe("/tmp-xdg-cfg/kveria");

    const keymapRes = runCli(["keymap-check"]);
    expect(keymapRes.exitCode).toBe(0);
    expect(keymapRes.stdout).toContain("0 conflicts");
  });

  test("returns exit code 1 on unknown command", () => {
    const res = runCli(["unknown-subcommand"]);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("Unknown command");
  });
});
