import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import {
  DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS,
  DEFAULT_PLUGIN_TIMEOUT_MS,
  PluginHostError,
} from "./types.ts";

const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/;

/** Validated and realpath-confined entrypoint paths inside `installDir`. */
export interface ConfinedEntryPoint {
  /** Canonical real path of the plugin installation root directory. */
  readonly resolvedInstallDir: string;
  /** Canonical real path of the entrypoint file strictly inside `resolvedInstallDir`. */
  readonly resolvedEntryPath: string;
}

/**
 * Validates that a relative POSIX `entryPoint` resolves strictly inside
 * `installDir` after canonicalization (`realpathSync`), preventing path
 * traversal, absolute path escapes, backslash/NUL injection, and symlink escapes.
 *
 * Time Complexity: O(L), where L is path length.
 * Space Complexity: O(L).
 *
 * @param installDir Plugin installation root directory.
 * @param entryPoint Relative POSIX entry point declared in `manifest.json`.
 * @returns Canonicalized installation directory and entrypoint file path.
 * @throws {PluginHostError} With `UNSAFE_ENTRYPOINT` or `INVALID_PLUGIN_CONFIG` on violation.
 */
export function resolveConfinedEntryPoint(
  installDir: string,
  entryPoint: string,
): ConfinedEntryPoint {
  if (installDir.trim().length === 0 || installDir.includes("\0")) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      "Plugin installDir must be a non-empty valid path.",
    );
  }
  if (
    entryPoint.length === 0 ||
    entryPoint.includes("\0") ||
    entryPoint.includes("\\") ||
    entryPoint.startsWith("/") ||
    WINDOWS_DRIVE_PREFIX_RE.test(entryPoint)
  ) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Unsafe plugin entryPoint path: ${entryPoint}`,
    );
  }

  const normalizedEntry = entryPoint.startsWith("./")
    ? entryPoint.slice(2)
    : entryPoint;
  if (normalizedEntry.length === 0 || normalizedEntry.endsWith("/")) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint must reference a file: ${entryPoint}`,
    );
  }

  const segments = normalizedEntry.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new PluginHostError(
        "UNSAFE_ENTRYPOINT",
        `Plugin entryPoint contains forbidden segment "${segment}": ${entryPoint}`,
      );
    }
  }

  if (isAbsolute(normalizedEntry)) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint must be relative: ${entryPoint}`,
    );
  }

  const candidateInstallDir = resolve(installDir);
  if (
    !existsSync(candidateInstallDir) ||
    !statSync(candidateInstallDir).isDirectory()
  ) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Plugin installDir does not exist or is not a directory: ${installDir}`,
    );
  }

  const resolvedInstallDir = realpathSync(candidateInstallDir);
  const installPrefix = resolvedInstallDir.endsWith(sep)
    ? resolvedInstallDir
    : resolvedInstallDir + sep;
  const candidateEntryPath = resolve(resolvedInstallDir, normalizedEntry);
  if (!candidateEntryPath.startsWith(installPrefix)) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint escapes installDir: ${entryPoint}`,
    );
  }

  if (!existsSync(candidateEntryPath)) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint does not exist inside installDir: ${entryPoint}`,
    );
  }

  const resolvedEntryPath = realpathSync(candidateEntryPath);
  if (!resolvedEntryPath.startsWith(installPrefix)) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint symlink escapes installDir: ${entryPoint}`,
    );
  }

  if (!statSync(resolvedEntryPath).isFile()) {
    throw new PluginHostError(
      "UNSAFE_ENTRYPOINT",
      `Plugin entryPoint must be a regular file: ${entryPoint}`,
    );
  }

  return { resolvedInstallDir, resolvedEntryPath };
}

/**
 * Validates and normalizes an invocation timeout value in milliseconds.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param requestTimeoutMs Per-request timeout override.
 * @param configTimeoutMs Plugin-level default timeout override.
 * @param hostTimeoutMs Host-level default timeout override.
 * @returns Positive integer timeout in milliseconds.
 * @throws {PluginHostError} With `INVALID_PLUGIN_CONFIG` if non-positive or non-finite.
 */
export function resolveInvocationTimeoutMs(
  requestTimeoutMs?: number,
  configTimeoutMs?: number,
  hostTimeoutMs?: number,
): number {
  const effective =
    requestTimeoutMs ??
    configTimeoutMs ??
    hostTimeoutMs ??
    DEFAULT_PLUGIN_TIMEOUT_MS;
  if (!Number.isFinite(effective) || effective <= 0) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Plugin invocation timeout must be a positive finite number, got ${String(effective)}.`,
    );
  }
  return Math.floor(effective);
}

/**
 * Validates and normalizes a plugin startup/handshake timeout value in milliseconds.
 * Defaults to `DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS` (5000ms).
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param configStartupTimeoutMs Plugin-level startup timeout override.
 * @param hostStartupTimeoutMs Host-level startup timeout override.
 * @returns Positive integer startup timeout in milliseconds.
 * @throws {PluginHostError} With `INVALID_PLUGIN_CONFIG` if non-positive or non-finite.
 */
export function resolveStartupTimeoutMs(
  configStartupTimeoutMs?: number,
  hostStartupTimeoutMs?: number,
): number {
  const effective =
    configStartupTimeoutMs ??
    hostStartupTimeoutMs ??
    DEFAULT_PLUGIN_STARTUP_TIMEOUT_MS;
  if (!Number.isFinite(effective) || effective <= 0) {
    throw new PluginHostError(
      "INVALID_PLUGIN_CONFIG",
      `Plugin startup timeout must be a positive finite number, got ${String(effective)}.`,
    );
  }
  return Math.floor(effective);
}

/**
 * Races an async startup or handshake promise against a strict timeout ceiling,
 * ensuring non-Error rejections are wrapped as `Error` instances and timers are
 * always cleared on settlement.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param operation Async startup or handshake operation.
 * @param timeoutMs Timeout limit in milliseconds.
 * @param pluginId Reverse-DNS plugin identifier used in timeout diagnostics.
 * @returns Resolved value of `operation`.
 * @throws {PluginHostError} With `RUNTIME_TIMEOUT` if `timeoutMs` elapses first.
 */
export function runPromiseWithStartupTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  pluginId: string,
): Promise<T> {
  return new Promise<T>((resolveOp, rejectOp) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      rejectOp(
        new PluginHostError(
          "RUNTIME_TIMEOUT",
          `Plugin "${pluginId}" startup/handshake timed out after ${timeoutMs}ms.`,
        ),
      );
    }, timeoutMs);

    operation.then(
      (value) => {
        clearTimeout(timer);
        if (settled) {
          return;
        }
        settled = true;
        resolveOp(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (settled) {
          return;
        }
        settled = true;
        rejectOp(
          error instanceof Error
            ? error
            : new Error(toDiagnosticMessage(error)),
        );
      },
    );
  });
}

/**
 * Normalizes an unknown error value into a concise diagnostic message string.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param error Unknown thrown value.
 * @returns Human-readable diagnostic message.
 */
export function toDiagnosticMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * Loads a Node/Bun builtin module dynamically via `process.getBuiltinModule`
 * so browser bundles (such as `apps/desktop`) do not fail static analysis on
 * server/main-only builtins like `node:worker_threads` or `node:child_process`.
 *
 * Time Complexity: O(1).
 * Space Complexity: O(1).
 *
 * @param moduleId Builtin module specifier (e.g. `"node:worker_threads"`).
 * @returns Loaded builtin module namespace.
 * @throws {PluginHostError} With `INVALID_PLUGIN_CONFIG` if running in a browser without Node builtins.
 */
export function requireNodeBuiltinModule<T>(moduleId: string): T {
  const proc = (
    globalThis as unknown as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => T | undefined;
      };
    }
  ).process;
  const builtin = proc?.getBuiltinModule?.(moduleId);
  if (builtin !== undefined) {
    return builtin;
  }
  throw new PluginHostError(
    "INVALID_PLUGIN_CONFIG",
    `Builtin module "${moduleId}" is unavailable in this runtime environment.`,
  );
}
