import {
  accessSync,
  constants as fsConstants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

const NODE_PTY_PACKAGE_NAME = "node-pty";
const EXACT_SEMVER_PATTERN =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Verified runtime details for the installed `node-pty` native backend. */
export interface NodePtyInstallationInfo {
  /** Root directory of the resolved `node-pty` package. */
  readonly packageDir: string;
  /** Installed `node-pty` package version. */
  readonly version: string;
  /** Exact version declared in `apps/desktop/package.json`. */
  readonly declaredVersion: string;
  /** Directory containing the loadable native addon for this platform/architecture. */
  readonly nativeDir: string;
  /** Absolute path to `pty.node` inside `nativeDir`. */
  readonly nativeEntryPath: string;
}

/** Result of loading and spawning through `node-pty` inside the Electron runtime. */
export interface NodePtyElectronSmokeResult {
  /** Electron version reported by the smoke runtime. */
  readonly electronVersion: string;
  /** Node module ABI version reported by the Electron smoke runtime. */
  readonly modulesVersion: string;
  /** Node-API version reported by the Electron smoke runtime. */
  readonly napiVersion: string;
  /** Resolved `node-pty` entry path used by the smoke runtime. */
  readonly resolvedPath: string;
  /** Whether the deterministic PTY child produced the expected marker output. */
  readonly spawned: boolean;
}

/** Result of loading the real `node-pty` module inside the current runtime. */
export interface NodePtyRuntimeLoadInfo {
  /** Resolved `node-pty` entry path loaded by the current runtime. */
  readonly resolvedPath: string;
  /** Confirmed `spawn` export type (`"function"`). */
  readonly spawnExportType: "function";
}

function desktopPackageJsonPath(repoRoot: string): string {
  return join(repoRoot, "apps", "desktop", "package.json");
}

function resolveNodePtyPackageDir(repoRoot: string): string {
  const desktopRequire = createRequire(desktopPackageJsonPath(repoRoot));
  try {
    return dirname(
      resolve(desktopRequire.resolve(`${NODE_PTY_PACKAGE_NAME}/package.json`)),
    );
  } catch {
    const entryPath = desktopRequire.resolve(NODE_PTY_PACKAGE_NAME);
    let cursor = dirname(entryPath);
    while (true) {
      const packageJsonPath = join(cursor, "package.json");
      if (existsSync(packageJsonPath)) {
        const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
          readonly name?: string;
        };
        if (parsed.name === NODE_PTY_PACKAGE_NAME) {
          return cursor;
        }
      }
      const parent = dirname(cursor);
      if (parent === cursor) {
        throw new Error(
          `Unable to locate ${NODE_PTY_PACKAGE_NAME} package root from ${entryPath}.`,
        );
      }
      cursor = parent;
    }
  }
}

function requiredNativeEntries(platform: NodeJS.Platform): readonly string[] {
  if (platform === "win32") {
    return ["pty.node", "conpty.node", "conpty_console_list.node"];
  }
  if (platform === "darwin") {
    return ["pty.node", "spawn-helper"];
  }
  return ["pty.node"];
}

function candidateNativeDirs(
  packageDir: string,
  platform: NodeJS.Platform,
  arch: string,
): readonly string[] {
  return [
    join(packageDir, "build", "Release"),
    join(packageDir, "build", "Debug"),
    join(packageDir, "prebuilds", `${platform}-${arch}`),
  ];
}

function dirHasNativeEntries(dir: string, platform: NodeJS.Platform): boolean {
  return requiredNativeEntries(platform).every((entry) =>
    existsSync(join(dir, entry)),
  );
}

function findNodePtyNativeDir(
  packageDir: string,
  platform: NodeJS.Platform,
  arch: string,
): string | null {
  for (const candidate of candidateNativeDirs(packageDir, platform, arch)) {
    if (dirHasNativeEntries(candidate, platform)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves the installed `node-pty` package from `apps/desktop` and verifies
 * that it is pinned to an exact version and contains a native addon matching
 * the current platform and architecture.
 *
 * Time Complexity: O(C), where C is the number of native candidate directories.
 * Space Complexity: O(1) beyond resolved path strings.
 *
 * @param repoRoot Monorepo root directory (defaults to this repository).
 * @param platform Target platform to validate (defaults to `process.platform`).
 * @param arch Target CPU architecture to validate (defaults to `process.arch`).
 * @returns Verified installation metadata.
 * @throws {Error} If the package is undeclared, unpinned, missing, or lacks its native addon.
 */
export function validateNodePtyInstallation(
  repoRoot: string = resolve(import.meta.dir, ".."),
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): NodePtyInstallationInfo {
  const desktopPackage = JSON.parse(
    readFileSync(desktopPackageJsonPath(repoRoot), "utf8"),
  ) as {
    readonly dependencies?: Readonly<Record<string, string>>;
  };
  const declaredVersion = desktopPackage.dependencies?.[NODE_PTY_PACKAGE_NAME];
  if (declaredVersion === undefined) {
    throw new Error(
      `${NODE_PTY_PACKAGE_NAME} must be declared in apps/desktop/package.json.`,
    );
  }
  if (!EXACT_SEMVER_PATTERN.test(declaredVersion)) {
    throw new Error(
      `${NODE_PTY_PACKAGE_NAME} must be pinned to an exact version, found "${declaredVersion}".`,
    );
  }

  const packageDir = resolveNodePtyPackageDir(repoRoot);
  const installedPackage = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as {
    readonly name?: string;
    readonly version?: string;
  };
  if (installedPackage.name !== NODE_PTY_PACKAGE_NAME) {
    throw new Error(
      `Resolved package "${installedPackage.name ?? "<unknown>"}" is not ${NODE_PTY_PACKAGE_NAME}.`,
    );
  }
  if (installedPackage.version !== declaredVersion) {
    throw new Error(
      `${NODE_PTY_PACKAGE_NAME} installed version "${installedPackage.version ?? "<unknown>"}" does not match pinned "${declaredVersion}".`,
    );
  }

  const nativeDir = findNodePtyNativeDir(packageDir, platform, arch);
  if (nativeDir === null) {
    const searched = candidateNativeDirs(packageDir, platform, arch).join(", ");
    const expected = requiredNativeEntries(platform).join(", ");
    throw new Error(
      `${NODE_PTY_PACKAGE_NAME} native addon for ${platform}-${arch} is missing. Expected [${expected}] in one of: ${searched}.`,
    );
  }

  return {
    packageDir,
    version: installedPackage.version ?? declaredVersion,
    declaredVersion,
    nativeDir,
    nativeEntryPath: join(nativeDir, "pty.node"),
  };
}

/**
 * Loads the installed `node-pty` module through normal `apps/desktop` package
 * resolution in the current runtime and verifies its native addon initializes
 * and exposes a callable `spawn` function. This catches missing, corrupt, or
 * wrong-architecture native binaries during build and test gates.
 *
 * Time Complexity: O(1) beyond native module initialization.
 * Space Complexity: O(1).
 *
 * @param repoRoot Monorepo root directory (defaults to this repository).
 * @returns Resolved module path and confirmed `spawn` export type.
 * @throws {Error} If module resolution, native initialization, or export validation fails.
 */
export function verifyNodePtyRuntimeLoad(
  repoRoot: string = resolve(import.meta.dir, ".."),
): NodePtyRuntimeLoadInfo {
  const desktopRequire = createRequire(desktopPackageJsonPath(repoRoot));
  const resolvedPath = desktopRequire.resolve(NODE_PTY_PACKAGE_NAME);
  let loaded: unknown;
  try {
    loaded = desktopRequire(NODE_PTY_PACKAGE_NAME) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to initialize ${NODE_PTY_PACKAGE_NAME} native backend: ${message}`,
      { cause: error },
    );
  }
  const candidate =
    loaded !== null &&
    typeof loaded === "object" &&
    "default" in loaded &&
    (loaded as { readonly default?: unknown }).default !== undefined
      ? (loaded as { readonly default: unknown }).default
      : loaded;
  if (
    candidate === null ||
    typeof candidate !== "object" ||
    typeof (candidate as { readonly spawn?: unknown }).spawn !== "function"
  ) {
    throw new Error(
      `Loaded ${NODE_PTY_PACKAGE_NAME} module does not expose a spawn() function.`,
    );
  }
  return {
    resolvedPath,
    spawnExportType: "function",
  };
}

/**
 * Copies the minimal runtime tree of `node-pty` (package metadata, `lib/`, and
 * the validated native addon directory) into `apps/desktop/dist/node_modules`
 * so the built Electron main entry resolves the backend when the terminal
 * drawer is actually opened.
 *
 * Time Complexity: O(F + B), where F is file count and B is copied bytes.
 * Space Complexity: O(F) for the target directory tree.
 *
 * @param repoRoot Monorepo root directory.
 * @param installation Validated installation metadata from `validateNodePtyInstallation`.
 * @returns Absolute path to the staged `node-pty` package inside `dist`.
 * @throws {Error} If the staged copy does not contain the expected native addon.
 */
export function copyNodePtyRuntimeToDesktopDist(
  repoRoot: string,
  installation: NodePtyInstallationInfo,
): string {
  const targetDir = join(
    repoRoot,
    "apps",
    "desktop",
    "dist",
    "node_modules",
    NODE_PTY_PACKAGE_NAME,
  );
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  cpSync(
    join(installation.packageDir, "package.json"),
    join(targetDir, "package.json"),
  );
  cpSync(join(installation.packageDir, "lib"), join(targetDir, "lib"), {
    recursive: true,
    force: true,
    dereference: true,
  });
  const typingsDir = join(installation.packageDir, "typings");
  if (existsSync(typingsDir)) {
    cpSync(typingsDir, join(targetDir, "typings"), {
      recursive: true,
      force: true,
      dereference: true,
    });
  }

  const nativeRelativeDir = relative(
    installation.packageDir,
    installation.nativeDir,
  );
  if (
    nativeRelativeDir.length === 0 ||
    nativeRelativeDir.startsWith(`..${sep}`)
  ) {
    throw new Error(
      `Refusing to stage ${NODE_PTY_PACKAGE_NAME} native directory outside package root: ${installation.nativeDir}`,
    );
  }
  cpSync(installation.nativeDir, join(targetDir, nativeRelativeDir), {
    recursive: true,
    force: true,
    dereference: true,
  });

  const stagedNativeDir = findNodePtyNativeDir(
    targetDir,
    process.platform,
    process.arch,
  );
  if (stagedNativeDir === null) {
    throw new Error(
      `Staged ${NODE_PTY_PACKAGE_NAME} package at ${targetDir} is missing its native addon.`,
    );
  }
  return targetDir;
}

function isExecutableFile(candidate: string): boolean {
  if (!existsSync(candidate)) {
    return false;
  }
  try {
    if (!statSync(candidate).isFile()) {
      return false;
    }
    accessSync(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function compareVersionDescending(left: string, right: string): number {
  const leftParts = left.split(/[.-]/);
  const rightParts = right.split(/[.-]/);
  const maxLength = Math.max(leftParts.length, rightParts.length);
  for (let i = 0; i < maxLength; i += 1) {
    const leftPart = leftParts[i] ?? "0";
    const rightPart = rightParts[i] ?? "0";
    const leftNumber = Number(leftPart);
    const rightNumber = Number(rightPart);
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      if (leftNumber !== rightNumber) {
        return rightNumber - leftNumber;
      }
    } else if (leftPart !== rightPart) {
      return rightPart.localeCompare(leftPart);
    }
  }
  return 0;
}

/**
 * Discovers an Electron binary for build-time native-addon compatibility
 * checks, checking explicit environment overrides first, then `PATH`, then the
 * Nix store on Linux.
 *
 * Time Complexity: O(P + S log S), where P is `PATH` entries and S is matching Nix store candidates.
 * Space Complexity: O(P + S).
 *
 * @param env Environment map (defaults to `process.env`).
 * @returns Absolute path to a usable Electron binary, or `null` when unavailable.
 */
export function resolveElectronBinary(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  for (const key of ["KVERIA_ELECTRON_BIN", "ELECTRON_BIN"]) {
    const explicitPath = env[key]?.trim();
    if (
      explicitPath !== undefined &&
      explicitPath.length > 0 &&
      isExecutableFile(explicitPath)
    ) {
      return explicitPath;
    }
  }

  const pathValue = env.PATH ?? "";
  const executableNames =
    process.platform === "win32"
      ? ["electron.exe", "electron.cmd", "electron"]
      : ["electron"];
  for (const directory of pathValue.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    for (const executableName of executableNames) {
      const candidate = join(directory, executableName);
      if (isExecutableFile(candidate)) {
        return candidate;
      }
    }
  }

  if (process.platform === "linux" && existsSync("/nix/store")) {
    try {
      const matches = readdirSync("/nix/store")
        .map((entry) => {
          const match = /-electron-(\d+\.\d+\.\d+(?:[.-][0-9A-Za-z.]+)?)$/.exec(
            entry,
          );
          return match === null
            ? null
            : { entry, version: match[1] ?? "0.0.0" };
        })
        .filter(
          (
            item,
          ): item is { readonly entry: string; readonly version: string } =>
            item !== null,
        )
        .sort((left, right) =>
          compareVersionDescending(left.version, right.version),
        );
      for (const match of matches) {
        const candidate = join("/nix/store", match.entry, "bin", "electron");
        if (isExecutableFile(candidate)) {
          return candidate;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Runs a deterministic PTY spawn smoke check inside the Electron binary's
 * Node runtime (`ELECTRON_RUN_AS_NODE=1`), resolving `node-pty` from the built
 * Electron main entry so the packaged app's module resolution path is tested.
 *
 * Time Complexity: O(R) for measured child startup/output plus process startup.
 * Space Complexity: O(1) beyond captured child output.
 *
 * @param electronBinary Path to a usable Electron executable.
 * @param desktopMainEntryPath Path to the built `apps/desktop/dist/electron-main.mjs`.
 * @returns Parsed smoke result including Electron runtime versions and resolved path.
 * @throws {Error} If resolution, native loading, spawning, output, or exit fails.
 */
export function runNodePtyElectronSmoke(
  electronBinary: string,
  desktopMainEntryPath: string,
): NodePtyElectronSmokeResult {
  const entryPath = resolve(desktopMainEntryPath);
  if (!existsSync(entryPath)) {
    throw new Error(
      `Desktop main entry does not exist for Electron smoke check: ${entryPath}`,
    );
  }

  const tempDir = mkdtempSync(join(tmpdir(), "kveria-node-pty-smoke-"));
  const scriptPath = join(tempDir, "smoke.cjs");
  const smokeScript = `"use strict";
const { createRequire } = require("node:module");

if (typeof process.versions.electron !== "string") {
  throw new Error("Smoke script did not run inside an Electron runtime.");
}

const requireFromMain = createRequire(process.env.KVERIA_NODE_PTY_SMOKE_ENTRY);
const resolvedPath = requireFromMain.resolve("node-pty");
const nodePty = requireFromMain("node-pty");
if (nodePty === null || typeof nodePty.spawn !== "function") {
  throw new Error("node-pty did not expose a spawn() function.");
}

const child = nodePty.spawn(
  process.execPath,
  ["-e", "console.log('KVERIA_NODE_PTY_ELECTRON_OK')"],
  {
    name: "xterm-256color",
    cols: 80,
    rows: 24,
    cwd: process.cwd(),
    env: { ...process.env, TERM: "xterm-256color" },
  },
);

let output = "";
const timer = setTimeout(() => {
  try {
    child.kill();
  } catch {}
  console.error("Timed out waiting for node-pty smoke child.");
  process.exit(1);
}, 5000);

child.onData((chunk) => {
  output += chunk;
});
child.onExit(({ exitCode }) => {
  clearTimeout(timer);
  if (exitCode !== 0 || !output.includes("KVERIA_NODE_PTY_ELECTRON_OK")) {
    console.error(
      "Unexpected PTY smoke result: " + JSON.stringify({ exitCode, output }),
    );
    process.exit(1);
  }
  process.stdout.write(
    JSON.stringify({
      resolvedPath,
      electronVersion: process.versions.electron,
      modulesVersion: String(process.versions.modules),
      napiVersion: String(process.versions.napi),
      spawned: true,
    }) + "\\n",
  );
  process.exit(0);
});
`;

  try {
    writeFileSync(scriptPath, smokeScript, "utf8");
    const proc = spawnSync(electronBinary, [scriptPath], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        KVERIA_NODE_PTY_SMOKE_ENTRY: entryPath,
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    if (proc.error !== undefined) {
      throw new Error(
        `Electron node-pty smoke check failed to start: ${proc.error.message}`,
      );
    }
    if (proc.status !== 0) {
      throw new Error(
        `Electron node-pty smoke check exited with status ${String(proc.status)}: ${proc.stderr.trim() || proc.stdout.trim()}`,
      );
    }
    const lastLine =
      proc.stdout
        .trim()
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .at(-1) ?? "";
    let parsed: Partial<NodePtyElectronSmokeResult>;
    try {
      parsed = JSON.parse(lastLine) as Partial<NodePtyElectronSmokeResult>;
    } catch {
      throw new Error(
        `Electron node-pty smoke check emitted invalid JSON: ${proc.stdout.trim()}`,
      );
    }
    if (
      parsed.spawned !== true ||
      typeof parsed.resolvedPath !== "string" ||
      typeof parsed.electronVersion !== "string" ||
      typeof parsed.modulesVersion !== "string" ||
      typeof parsed.napiVersion !== "string"
    ) {
      throw new Error(
        `Electron node-pty smoke check returned incomplete data: ${lastLine}`,
      );
    }
    return {
      electronVersion: parsed.electronVersion,
      modulesVersion: parsed.modulesVersion,
      napiVersion: parsed.napiVersion,
      resolvedPath: parsed.resolvedPath,
      spawned: parsed.spawned,
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
