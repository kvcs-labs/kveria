import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createPtySessionManager,
  IpcProtocolError,
  type NodePtyModuleLike,
  type NodePtyProcessLike,
} from "../../apps/desktop/electron/index.ts";
import {
  resolveElectronBinary,
  runNodePtyElectronSmoke,
  validateNodePtyInstallation,
  verifyNodePtyRuntimeLoad,
} from "../../scripts/node-pty-runtime.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-node-pty-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function resolveNodeBinary(): string | null {
  const override = process.env.KVERIA_NODE_BIN?.trim();
  if (override !== undefined && override.length > 0 && existsSync(override)) {
    return override;
  }
  const fromPath = Bun.which("node");
  return fromPath;
}

function makeStubNodePtyProcess(): NodePtyProcessLike {
  return {
    pid: 7001,
    onData() {
      return { dispose() {} };
    },
    onExit() {
      return { dispose() {} };
    },
    write() {},
    resize() {},
    kill() {},
  };
}

function writeSmokeHelper(helperPath: string): void {
  writeFileSync(
    helperPath,
    [
      'process.stdout.write("READY\\n");',
      'process.stdin.setEncoding("utf8");',
      'let pending = "";',
      'process.stdin.on("data", (chunk) => {',
      "  pending += chunk;",
      '  while (pending.includes("\\n")) {',
      '    const index = pending.indexOf("\\n");',
      "    const rawLine = pending.slice(0, index);",
      "    pending = pending.slice(index + 1);",
      '    const line = rawLine.endsWith("\\r") ? rawLine.slice(0, -1) : rawLine;',
      '    if (line === "exit") {',
      '      process.stdout.write("BYE\\n");',
      "      process.exit(0);",
      "    }",
      '    process.stdout.write("ECHO:" + line + "\\n");',
      "  }",
      "});",
      'process.stdout.on("resize", () => {',
      '  process.stdout.write("RESIZE:" + String(process.stdout.columns ?? 0) + "x" + String(process.stdout.rows ?? 0) + "\\n");',
      "});",
      "",
    ].join("\n"),
    "utf8",
  );
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Real node-pty backend integration", () => {
  test("resolves the pinned node-pty package and native addon from apps/desktop", () => {
    const installation = validateNodePtyInstallation(REPO_ROOT);
    expect(installation.version).toBe(installation.declaredVersion);
    expect(installation.packageDir.length).toBeGreaterThan(0);
    expect(existsSync(installation.packageDir)).toBe(true);
    expect(existsSync(installation.nativeDir)).toBe(true);
    expect(existsSync(installation.nativeEntryPath)).toBe(true);
    const loadInfo = verifyNodePtyRuntimeLoad(REPO_ROOT);
    expect(loadInfo.spawnExportType).toBe("function");
    expect(loadInfo.resolvedPath).toContain(
      join("node-pty", "lib", "index.js"),
    );
  });

  test("keeps node-pty loading lazy until an approved spawn actually needs it", async () => {
    const tempDir = makeTempDir();
    const env = {
      HOME: tempDir,
      PATH: process.env.PATH ?? "/usr/bin:/bin",
    };
    let importerCalls = 0;
    const stubModule: NodePtyModuleLike = {
      spawn: () => makeStubNodePtyProcess(),
    };

    const deniedManager = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      profileGrantMode: "deny",
      nodePtyImporter: () => {
        importerCalls += 1;
        return Promise.resolve(stubModule);
      },
    });
    expect(deniedManager.listSessions()).toEqual([]);
    expect(importerCalls).toBe(0);
    let deniedError: unknown;
    try {
      await deniedManager.openSession({ command: "sh" });
    } catch (error: unknown) {
      deniedError = error;
    }
    expect(deniedError).toBeInstanceOf(IpcProtocolError);
    expect(importerCalls).toBe(0);

    const allowedManager = createPtySessionManager({
      env,
      defaultCwd: tempDir,
      profileGrantMode: "allow",
      nodePtyImporter: () => {
        importerCalls += 1;
        return Promise.resolve(stubModule);
      },
    });
    expect(importerCalls).toBe(0);
    const first = await allowedManager.openSession({ command: "sh" });
    const second = await allowedManager.openSession({ command: "sh" });
    expect(first.sessionId).not.toBe(second.sessionId);
    expect(importerCalls).toBe(1);
    allowedManager.disposeAll();
  });

  const nodeBinary = resolveNodeBinary();
  test.skipIf(nodeBinary === null)(
    "spawns, writes, resizes, and exits through real node-pty in Node runtime",
    async () => {
      const binary = nodeBinary;
      if (binary === null) {
        return;
      }
      const tempDir = makeTempDir();
      const helperPath = join(tempDir, "pty-smoke-helper.cjs");
      writeSmokeHelper(helperPath);

      const buildResult = await Bun.build({
        entrypoints: [
          join(REPO_ROOT, "tests", "fixtures", "pty-node-smoke.ts"),
        ],
        outdir: tempDir,
        target: "bun",
        format: "esm",
        minify: false,
        naming: "smoke.mjs",
        external: ["node-pty"],
      });
      if (!buildResult.success) {
        const logs = buildResult.logs.map((log) => log.message).join("\n");
        throw new Error(`Failed to bundle node-pty smoke harness:\n${logs}`);
      }

      symlinkSync(
        join(REPO_ROOT, "apps", "desktop", "node_modules"),
        join(tempDir, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );

      const smokeProc = spawnSync(
        binary,
        [join(tempDir, "smoke.mjs"), tempDir, helperPath],
        {
          encoding: "utf8",
          timeout: 10_000,
        },
      );
      if (smokeProc.error !== undefined) {
        throw new Error(
          `Node node-pty smoke process failed to start: ${smokeProc.error.message}`,
        );
      }
      if (smokeProc.status !== 0) {
        throw new Error(
          `Node node-pty smoke process exited with ${String(smokeProc.status)}: ${smokeProc.stderr.trim() || smokeProc.stdout.trim()}`,
        );
      }

      const lastLine =
        smokeProc.stdout
          .trim()
          .split(/\r?\n/)
          .filter((line) => line.trim().length > 0)
          .at(-1) ?? "";
      const parsed = JSON.parse(lastLine) as {
        readonly pid: number;
        readonly output: string;
        readonly exit: { readonly exitCode: number; readonly signal?: number };
      };
      expect(parsed.pid).toBeGreaterThan(0);
      expect(parsed.output).toContain("READY");
      expect(parsed.output).toContain("ECHO:ping");
      expect(parsed.output).toContain("RESIZE:100x30");
      expect(parsed.output).toContain("BYE");
      expect(parsed.exit.exitCode).toBe(0);
    },
  );

  test("validates node-pty loads and spawns inside the Electron runtime when staged build exists", () => {
    validateNodePtyInstallation(REPO_ROOT);
    const electronBinary = resolveElectronBinary();
    const distEntry = join(
      REPO_ROOT,
      "apps",
      "desktop",
      "dist",
      "electron-main.mjs",
    );
    if (electronBinary === null || !existsSync(distEntry)) {
      return;
    }

    const smoke = runNodePtyElectronSmoke(electronBinary, distEntry);
    expect(smoke.spawned).toBe(true);
    expect(smoke.electronVersion.length).toBeGreaterThan(0);
    expect(Number(smoke.napiVersion)).toBeGreaterThanOrEqual(8);
    expect(smoke.resolvedPath).toContain(
      join("apps", "desktop", "dist", "node_modules", "node-pty"),
    );
  });
});
