import type {
  CapabilityAccessDecision,
  CapabilityAccessRequest,
  CapabilityGrantMode,
  EnvMap,
} from "@kveria/core";
import type {
  PtyDataEvent,
  PtyExitEvent,
  PtyOpenRequest,
  PtyOpenResult,
  PtyResizeRequest,
  PtyWriteRequest,
} from "@kveria/desktop-ipc";

/** Cleanup handle returned by `node-pty` event subscriptions. */
export interface PtyDisposableLike {
  dispose(): void;
}

/** Exit event payload emitted by a `node-pty` child process. */
export interface NodePtyExitEvent {
  readonly exitCode: number;
  readonly signal?: number;
}

/** Spawn options accepted by `node-pty` and injectable PTY factories. */
export interface NodePtySpawnOptions {
  readonly name?: string;
  readonly cols: number;
  readonly rows: number;
  readonly cwd: string;
  readonly env: Record<string, string>;
}

/** Minimal `IPty` process surface decoupled from native `node-pty` addons. */
export interface NodePtyProcessLike {
  readonly pid: number;
  readonly cols?: number;
  readonly rows?: number;
  onData(listener: (data: string) => void): PtyDisposableLike | void;
  onExit(listener: (event: NodePtyExitEvent) => void): PtyDisposableLike | void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

/** Minimal `node-pty` module shape loaded dynamically at runtime. */
export interface NodePtyModuleLike {
  spawn(
    file: string,
    args: string[],
    options: NodePtySpawnOptions,
  ): NodePtyProcessLike;
}

/** Injectable factory spawning a `NodePtyProcessLike` without native `node-pty`. */
export type PtySpawnFactory = (
  command: string,
  args: readonly string[],
  options: NodePtySpawnOptions,
) => NodePtyProcessLike;

/** Override context passed into the 6-layer capability lattice for `pty:spawn`. */
export interface PtyCapabilityContext {
  readonly pluginId?: string;
  readonly manifestCapabilities?: readonly string[];
  readonly expectedManifestSha256?: string;
  readonly actualManifestSha256?: string;
  readonly globalPluginsEnabled?: boolean;
  readonly profileGrantMode?: CapabilityGrantMode;
  readonly allowedVaultIds?: readonly string[];
  readonly activeVaultId?: string;
  readonly runtimeSandboxPassed?: boolean;
}

/** Evaluator function mirroring `evaluateCapabilityAccess` from `@kveria/core`. */
export type PtyCapabilityEvaluator = (
  request: CapabilityAccessRequest,
) => CapabilityAccessDecision;

/** Event sink subscribed by the Electron main host to forward PTY events. */
export interface PtyEventSink {
  readonly onData?: (event: PtyDataEvent) => void;
  readonly onExit?: (event: PtyExitEvent) => void;
}

/** Configuration options accepted by `createPtySessionManager`. */
export interface PtyManagerOptions {
  readonly env?: EnvMap;
  readonly defaultCwd?: string;
  readonly allowedCwds?: readonly string[];
  readonly allowedEnvKeys?: readonly string[];
  readonly maxSessions?: number;
  readonly profileGrantMode?: CapabilityGrantMode | (() => CapabilityGrantMode);
  readonly capabilityContext?: PtyCapabilityContext;
  readonly capabilityEvaluator?: PtyCapabilityEvaluator;
  readonly approvalHandler?: (
    decision: CapabilityAccessDecision,
  ) => Promise<boolean> | boolean;
  readonly ptyFactory?: PtySpawnFactory;
  readonly nodePtyImporter?: () => Promise<NodePtyModuleLike>;
  readonly onData?: (event: PtyDataEvent) => void;
  readonly onExit?: (event: PtyExitEvent) => void;
  readonly nowIso?: () => string;
}

/** Read-only metadata snapshot describing an active managed PTY session. */
export interface PtySessionSummary {
  readonly sessionId: string;
  readonly pid: number;
  readonly command: string;
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
  readonly createdAt: string;
}

/** Capability-gated manager owning bounded interactive PTY child sessions. */
export interface PtySessionManager {
  openSession(request: PtyOpenRequest): Promise<PtyOpenResult>;
  writeSession(request: PtyWriteRequest): void;
  resizeSession(request: PtyResizeRequest): void;
  closeSession(sessionId: string): boolean;
  listSessions(): readonly PtySessionSummary[];
  subscribe(sink: PtyEventSink): () => void;
  disposeAll(): void;
}
