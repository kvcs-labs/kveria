import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { buildSanitizedSubprocessEnv } from "@kveria/agent";
import {
  computeManifestSha256,
  evaluateCapabilityAccess,
  type CapabilityAccessRequest,
  type CapabilityGrantMode,
  type EnvMap,
} from "@kveria/core";
import {
  IPC_CHANNELS,
  IpcProtocolError,
  type PtyDataEvent,
  type PtyExitEvent,
  type PtyOpenRequest,
  type PtyOpenResult,
  type PtyResizeRequest,
  type PtyWriteRequest,
} from "@kveria/desktop-ipc";
import type {
  NodePtyModuleLike,
  NodePtyProcessLike,
  NodePtySpawnOptions,
  PtyDisposableLike,
  PtyEventSink,
  PtyManagerOptions,
  PtySessionManager,
  PtySessionSummary,
} from "./types.ts";

const NODE_PTY_SPECIFIER: string = "node-pty";

/** Maximum concurrent PTY sessions permitted in a single Electron host. */
export const PTY_MAX_CONCURRENT_SESSIONS = 8;

/** Default terminal column count when `cols` is omitted. */
export const PTY_DEFAULT_COLS = 80;

/** Default terminal row count when `rows` is omitted. */
export const PTY_DEFAULT_ROWS = 24;

/** Minimum allowed terminal column count. */
export const PTY_MIN_COLS = 20;

/** Maximum allowed terminal column count. */
export const PTY_MAX_COLS = 400;

/** Minimum allowed terminal row count. */
export const PTY_MIN_ROWS = 5;

/** Maximum allowed terminal row count. */
export const PTY_MAX_ROWS = 120;

const SHELL_METACHAR_PATTERN = /[;&|`$()<>\n\r'"\0]/;

const DISALLOWED_RUNNER_BASENAMES: ReadonlySet<string> = new Set([
  "npx",
  "npx.cmd",
  "npx.exe",
  "bunx",
  "bunx.cmd",
  "bunx.exe",
]);

const SECRET_ENV_KEY_PATTERN =
  /(?:^|_)(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|CREDENTIALS|AUTH_KEY|COOKIE)(?:$|_)/i;

const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const SECRET_PREFIX_TOKEN_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AIza[0-9A-Za-z_-]{12,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,})\b/g;
const CREDENTIAL_ASSIGNMENT_PATTERN =
  /\b(api[_-]?key|token|secret|password|authorization)\s*([=:])\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s,;]+)/gi;

const DEFAULT_PTY_PLUGIN_ID = "kveria.desktop.pty";
const DEFAULT_PTY_MANIFEST_SHA256 = computeManifestSha256(
  JSON.stringify({
    id: DEFAULT_PTY_PLUGIN_ID,
    capabilities: ["pty:spawn"],
  }),
);

interface ActivePtySession {
  readonly sessionId: string;
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
  cols: number;
  rows: number;
  readonly createdAt: string;
  readonly process: NodePtyProcessLike;
  readonly disposables: PtyDisposableLike[];
  closed: boolean;
}

function validateDimension(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
  field: string,
  channel: string,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `${field} must be an integer between ${min} and ${max}.`,
      channel,
    );
  }
  return value;
}

function validateCommand(rawCommand: string, channel: string): string {
  if (typeof rawCommand !== "string" || rawCommand.includes("\0")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "PTY command must be a NUL-free string.",
      channel,
    );
  }
  const trimmed = rawCommand.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "PTY command must not be empty.",
      channel,
    );
  }
  if (SHELL_METACHAR_PATTERN.test(trimmed)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "PTY command contains disallowed shell metacharacters.",
      channel,
    );
  }
  const segments = trimmed.split(/[\\/]+/);
  const baseName = (segments[segments.length - 1] ?? trimmed).toLowerCase();
  if (DISALLOWED_RUNNER_BASENAMES.has(baseName)) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      `On-the-fly runner "${baseName}" is forbidden in PTY sessions.`,
      channel,
    );
  }
  return trimmed;
}

function validateArgs(
  rawArgs: readonly string[] | undefined,
  channel: string,
): readonly string[] {
  if (rawArgs === undefined) {
    return [];
  }
  const validated: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (typeof arg !== "string" || arg.includes("\0")) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `PTY args[${i}] must be a NUL-free string.`,
        channel,
      );
    }
    if (SHELL_METACHAR_PATTERN.test(arg)) {
      throw new IpcProtocolError(
        "INVALID_PAYLOAD",
        `PTY args[${i}] contains disallowed shell metacharacters.`,
        channel,
      );
    }
    validated.push(arg);
  }
  return validated;
}

function canonicalizePathForScope(targetPath: string): string {
  const absolutePath = resolve(targetPath);
  if (existsSync(absolutePath)) {
    return realpathSync(absolutePath);
  }
  const missingSegments: string[] = [];
  let cursor = absolutePath;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) {
      return absolutePath;
    }
    missingSegments.unshift(basename(cursor));
    cursor = parent;
  }
  return resolve(realpathSync(cursor), ...missingSegments);
}

function resolveAndConfineCwd(
  requestedCwd: string | undefined,
  defaultCwd: string,
  allowedCwds: readonly string[] | undefined,
  channel: string,
): string {
  const rawCwd = requestedCwd ?? defaultCwd;
  if (typeof rawCwd !== "string" || rawCwd.includes("\0")) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "PTY cwd must be a NUL-free string.",
      channel,
    );
  }
  const trimmed = rawCwd.trim();
  if (trimmed.length === 0) {
    throw new IpcProtocolError(
      "INVALID_PAYLOAD",
      "PTY cwd must not be empty.",
      channel,
    );
  }
  const resolvedCwd = canonicalizePathForScope(trimmed);

  if (allowedCwds !== undefined && allowedCwds.length > 0) {
    const insideAllowed = allowedCwds.some((root) => {
      const resolvedRoot = canonicalizePathForScope(root);
      const rel = relative(resolvedRoot, resolvedCwd);
      return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    });
    if (!insideAllowed) {
      throw new IpcProtocolError(
        "PTY_CAPABILITY_DENIED",
        "PTY working directory is outside allowedCwds scope.",
        channel,
      );
    }
  }

  return resolvedCwd;
}

/**
 * Builds a minimal, K-10 safe environment dictionary for spawned PTY shells,
 * preserving `KVERIA_*`, `XDG_*`, `PATH`, `HOME`, `LANG`, `LC_ALL`, optional
 * allowlisted keys, and `TERM="xterm-256color"` while scrubbing secrets.
 *
 * Time Complexity: O(E), where E is the number of entries in `env`.
 * Space Complexity: O(E).
 *
 * @param env Source environment dictionary (defaults to `process.env`).
 * @param allowedEnvKeys Optional extra non-secret environment variable names.
 * @returns Sanitized environment map ready for `node-pty`.
 */
export function buildSanitizedPtyEnv(
  env: EnvMap = process.env,
  allowedEnvKeys: readonly string[] = [],
): Record<string, string> {
  const safeKveriaKeys = Object.keys(env).filter(
    (key) => key.startsWith("KVERIA_") && !SECRET_ENV_KEY_PATTERN.test(key),
  );
  const base = buildSanitizedSubprocessEnv(env, [
    ...safeKveriaKeys,
    ...allowedEnvKeys,
  ]);
  return {
    ...base,
    TERM: "xterm-256color",
  };
}

/**
 * Redacts high-entropy API keys, bearer tokens, and credential assignments
 * from outbound PTY stream chunks before emitting to the renderer (K-10).
 *
 * Time Complexity: O(N), where N is `chunk.length`.
 * Space Complexity: O(N).
 *
 * @param chunk Raw UTF-8 terminal chunk received from PTY stdout/stderr.
 * @returns Redacted terminal chunk safe for renderer transport.
 */
export function redactPtyOutputChunk(chunk: string): string {
  return chunk
    .replace(BEARER_TOKEN_PATTERN, "Bearer [REDACTED]")
    .replace(SECRET_PREFIX_TOKEN_PATTERN, "[REDACTED]")
    .replace(
      CREDENTIAL_ASSIGNMENT_PATTERN,
      (_match, key: string, sep: string) => `${key}${sep}[REDACTED]`,
    );
}

/**
 * Creates a fail-closed, capability-gated Electron main-process PTY manager
 * backed by dynamically imported `"node-pty"` or an injectable `ptyFactory`.
 *
 * @param options Capability policy, session bounds, env allowlist, and PTY factory overrides.
 * @returns `PtySessionManager` controller with idempotent cleanup.
 */
export function createPtySessionManager(
  options: PtyManagerOptions = {},
): PtySessionManager {
  const env = options.env ?? process.env;
  const defaultCwd = options.defaultCwd ?? env.HOME ?? process.cwd();
  const maxSessions = Math.max(
    1,
    Math.min(
      PTY_MAX_CONCURRENT_SESSIONS,
      options.maxSessions ?? PTY_MAX_CONCURRENT_SESSIONS,
    ),
  );
  const evaluateCapability =
    options.capabilityEvaluator ?? evaluateCapabilityAccess;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const sessions = new Map<string, ActivePtySession>();
  const sinks = new Set<PtyEventSink>();
  if (options.onData !== undefined || options.onExit !== undefined) {
    sinks.add({
      onData: options.onData,
      onExit: options.onExit,
    });
  }

  let cachedNodePtyModule: NodePtyModuleLike | null = null;

  const emitData = (event: PtyDataEvent): void => {
    for (const sink of sinks) {
      sink.onData?.(event);
    }
  };

  const emitExit = (event: PtyExitEvent): void => {
    for (const sink of sinks) {
      sink.onExit?.(event);
    }
  };

  const assertSpawnCapability = async (channel: string): Promise<void> => {
    const ctx = options.capabilityContext;
    const optionGrantMode =
      typeof options.profileGrantMode === "function"
        ? options.profileGrantMode()
        : options.profileGrantMode;
    const profileGrantMode: CapabilityGrantMode =
      ctx?.profileGrantMode ?? optionGrantMode ?? "deny";

    const request: CapabilityAccessRequest = {
      pluginId: ctx?.pluginId ?? DEFAULT_PTY_PLUGIN_ID,
      capability: "pty:spawn",
      manifestCapabilities: ctx?.manifestCapabilities ?? ["pty:spawn"],
      expectedManifestSha256:
        ctx?.expectedManifestSha256 ?? DEFAULT_PTY_MANIFEST_SHA256,
      actualManifestSha256:
        ctx?.actualManifestSha256 ?? DEFAULT_PTY_MANIFEST_SHA256,
      globalPluginsEnabled: ctx?.globalPluginsEnabled ?? true,
      profileGrantMode,
      ...(ctx?.allowedVaultIds !== undefined
        ? { allowedVaultIds: ctx.allowedVaultIds }
        : {}),
      ...(ctx?.activeVaultId !== undefined
        ? { activeVaultId: ctx.activeVaultId }
        : {}),
      runtimeSandboxPassed: ctx?.runtimeSandboxPassed ?? true,
    };

    const decision = evaluateCapability(request);
    if (decision.verdict === "deny") {
      throw new IpcProtocolError(
        "PTY_CAPABILITY_DENIED",
        `Capability "pty:spawn" denied at ${decision.blockingLayer ?? "lattice"} (${decision.reasonCode}).`,
        channel,
      );
    }
    if (decision.verdict === "prompt") {
      const approved =
        options.approvalHandler !== undefined
          ? await options.approvalHandler(decision)
          : false;
      if (!approved) {
        throw new IpcProtocolError(
          "PTY_APPROVAL_REQUIRED",
          `Capability "pty:spawn" requires explicit user approval (${decision.reasonCode}).`,
          channel,
        );
      }
    }
  };

  const spawnPtyProcess = async (
    command: string,
    args: readonly string[],
    spawnOptions: NodePtySpawnOptions,
    channel: string,
  ): Promise<NodePtyProcessLike> => {
    if (options.ptyFactory !== undefined) {
      return options.ptyFactory(command, args, spawnOptions);
    }

    if (cachedNodePtyModule === null) {
      let loaded: unknown;
      try {
        loaded = options.nodePtyImporter
          ? await options.nodePtyImporter()
          : await import(NODE_PTY_SPECIFIER);
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new IpcProtocolError(
          "PTY_UNAVAILABLE",
          `Interactive PTY backend ("node-pty") is unavailable: ${msg}`,
          channel,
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
        typeof (candidate as Partial<NodePtyModuleLike>).spawn !== "function"
      ) {
        throw new IpcProtocolError(
          "PTY_UNAVAILABLE",
          'Loaded "node-pty" module does not expose a spawn() function.',
          channel,
        );
      }
      cachedNodePtyModule = candidate as NodePtyModuleLike;
    }

    try {
      return cachedNodePtyModule.spawn(command, [...args], spawnOptions);
    } catch (error: unknown) {
      if (error instanceof IpcProtocolError) {
        throw error;
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new IpcProtocolError(
        "PTY_UNAVAILABLE",
        `Failed to spawn PTY process "${command}": ${msg}`,
        channel,
      );
    }
  };

  const cleanupSessionResources = (session: ActivePtySession): void => {
    if (session.closed) {
      return;
    }
    session.closed = true;
    sessions.delete(session.sessionId);
    for (const disposable of session.disposables) {
      try {
        disposable.dispose();
      } catch {
        // Ignore teardown errors from exited child handles.
      }
    }
    session.disposables.length = 0;
  };

  const openSession = async (
    request: PtyOpenRequest,
  ): Promise<PtyOpenResult> => {
    const channel = IPC_CHANNELS.ptyOpen;
    const command = validateCommand(request.command, channel);
    const args = validateArgs(request.args, channel);
    const cols = validateDimension(
      request.cols,
      PTY_DEFAULT_COLS,
      PTY_MIN_COLS,
      PTY_MAX_COLS,
      "cols",
      channel,
    );
    const rows = validateDimension(
      request.rows,
      PTY_DEFAULT_ROWS,
      PTY_MIN_ROWS,
      PTY_MAX_ROWS,
      "rows",
      channel,
    );
    const cwd = resolveAndConfineCwd(
      request.cwd,
      defaultCwd,
      options.allowedCwds,
      channel,
    );

    await assertSpawnCapability(channel);

    if (sessions.size >= maxSessions) {
      throw new IpcProtocolError(
        "PTY_LIMIT_EXCEEDED",
        `Maximum concurrent PTY session limit (${maxSessions}) exceeded.`,
        channel,
      );
    }

    const sanitizedEnv = buildSanitizedPtyEnv(env, options.allowedEnvKeys);
    const proc = await spawnPtyProcess(
      command,
      args,
      {
        name: "xterm-256color",
        cols,
        rows,
        cwd,
        env: sanitizedEnv,
      },
      channel,
    );

    const sessionId = `pty-${randomUUID()}`;
    const createdAt = nowIso();
    const session: ActivePtySession = {
      sessionId,
      pid: proc.pid,
      command,
      cwd,
      cols,
      rows,
      createdAt,
      process: proc,
      disposables: [],
      closed: false,
    };
    sessions.set(sessionId, session);

    const dataDisposable = proc.onData((rawChunk) => {
      if (session.closed) {
        return;
      }
      const safeChunk = redactPtyOutputChunk(rawChunk);
      emitData({ sessionId, data: safeChunk });
    });
    if (
      dataDisposable !== undefined &&
      typeof dataDisposable.dispose === "function"
    ) {
      session.disposables.push(dataDisposable);
    }

    const exitDisposable = proc.onExit((exitEvent) => {
      if (session.closed) {
        return;
      }
      cleanupSessionResources(session);
      emitExit({
        sessionId,
        exitCode: exitEvent.exitCode,
        ...(exitEvent.signal !== undefined ? { signal: exitEvent.signal } : {}),
      });
    });
    if (
      exitDisposable !== undefined &&
      typeof exitDisposable.dispose === "function"
    ) {
      session.disposables.push(exitDisposable);
    }

    return {
      sessionId,
      pid: proc.pid,
      command,
      cwd,
      cols,
      rows,
      createdAt,
    };
  };

  const writeSession = (request: PtyWriteRequest): void => {
    const channel = IPC_CHANNELS.ptyWrite;
    const session = sessions.get(request.sessionId);
    if (session === undefined || session.closed) {
      throw new IpcProtocolError(
        "PTY_SESSION_NOT_FOUND",
        `PTY session "${request.sessionId}" was not found or has already closed.`,
        channel,
      );
    }
    session.process.write(request.data);
  };

  const resizeSession = (request: PtyResizeRequest): void => {
    const channel = IPC_CHANNELS.ptyResize;
    const cols = validateDimension(
      request.cols,
      PTY_DEFAULT_COLS,
      PTY_MIN_COLS,
      PTY_MAX_COLS,
      "cols",
      channel,
    );
    const rows = validateDimension(
      request.rows,
      PTY_DEFAULT_ROWS,
      PTY_MIN_ROWS,
      PTY_MAX_ROWS,
      "rows",
      channel,
    );
    const session = sessions.get(request.sessionId);
    if (session === undefined || session.closed) {
      throw new IpcProtocolError(
        "PTY_SESSION_NOT_FOUND",
        `PTY session "${request.sessionId}" was not found or has already closed.`,
        channel,
      );
    }
    session.cols = cols;
    session.rows = rows;
    session.process.resize(cols, rows);
  };

  const closeSession = (sessionId: string): boolean => {
    const session = sessions.get(sessionId);
    if (session === undefined || session.closed) {
      return false;
    }
    cleanupSessionResources(session);
    try {
      session.process.kill();
    } catch {
      // Process may have exited between check and kill().
    }
    return true;
  };

  const listSessions = (): readonly PtySessionSummary[] => {
    return Array.from(sessions.values()).map((session) => ({
      sessionId: session.sessionId,
      pid: session.pid,
      command: session.command,
      cwd: session.cwd,
      cols: session.cols,
      rows: session.rows,
      createdAt: session.createdAt,
    }));
  };

  const subscribe = (sink: PtyEventSink): (() => void) => {
    sinks.add(sink);
    return () => {
      sinks.delete(sink);
    };
  };

  const disposeAll = (): void => {
    const ids = Array.from(sessions.keys());
    for (const sessionId of ids) {
      closeSession(sessionId);
    }
  };

  return {
    openSession,
    writeSession,
    resizeSession,
    closeSession,
    listSessions,
    subscribe,
    disposeAll,
  };
}
