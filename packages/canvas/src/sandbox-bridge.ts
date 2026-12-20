import {
  CANVAS_NODE_REGISTRY_LIMITS,
  CANVAS_NODE_EXPORT_FORMATS,
  type CanvasSandboxCapability,
} from "./node-registry.ts";
import {
  isSafeRelativeVaultPath,
  validateCanvasActorAction,
} from "./validation.ts";
import type { CanvasActorAction } from "./types.ts";

/** Scoped postMessage protocol channel for sandboxed Canvas UI renderers. */
export const CANVAS_SANDBOX_CHANNEL = "kveria.canvas.bridge.v1" as const;

/** Methods accepted by the host-mediated sandbox bridge. */
export const CANVAS_SANDBOX_METHODS = [
  "node.get",
  "node.update",
  "vault.read",
  "media.resolve",
  "approval.request",
  "export.request",
  "action.dispatch",
] as const;

/** Host-mediated sandbox RPC method name. */
export type CanvasSandboxMethod = (typeof CANVAS_SANDBOX_METHODS)[number];

/** Structured sandbox bridge error codes returned to renderer/host. */
export type CanvasSandboxBridgeErrorCode =
  | "INVALID_MESSAGE"
  | "INVALID_ORIGIN"
  | "INVALID_SOURCE"
  | "INVALID_SESSION"
  | "NOT_READY"
  | "UNKNOWN_METHOD"
  | "CAPABILITY_DENIED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_PARAMS"
  | "PATH_FORBIDDEN"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "METHOD_UNAVAILABLE"
  | "HANDLER_ERROR"
  | "DISPOSED";

/** Policy governing one sandboxed renderer iframe bridge. */
export interface CanvasSandboxBridgePolicy {
  readonly nodeId: string;
  readonly capabilities: readonly CanvasSandboxCapability[];
  readonly timeoutMs?: number;
  readonly maxPayloadBytes?: number;
  readonly maxMessagesPerSecond?: number;
  readonly allowedOrigins?: readonly string[];
  readonly sessionId?: string;
}

/** Safe node snapshot returned by the host `node.get` method. */
export interface CanvasSandboxNodeSnapshot {
  readonly nodeId: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly data: Readonly<Record<string, unknown>>;
  readonly readOnly: boolean;
  readonly size?: { readonly width: number; readonly height: number };
}

/** Host-mediated callbacks backing sandbox renderer RPC requests. */
export interface CanvasSandboxHostHandlers {
  readonly getNode?: () =>
    CanvasSandboxNodeSnapshot | Promise<CanvasSandboxNodeSnapshot>;
  readonly updateNode?: (
    patch: Record<string, unknown>,
  ) =>
    | void
    | { readonly ok: boolean; readonly error?: string }
    | Promise<void | { readonly ok: boolean; readonly error?: string }>;
  readonly vaultRead?: (request: {
    readonly path: string;
    readonly sourceRefId?: string;
  }) => unknown | Promise<unknown>;
  readonly resolveMedia?: (request: {
    readonly path: string;
    readonly sourceRefId?: string;
  }) => unknown | Promise<unknown>;
  readonly requestApproval?: (request: {
    readonly title?: string;
    readonly reason?: string;
  }) => unknown | Promise<unknown>;
  readonly requestExport?: (request: {
    readonly format?: string;
  }) => unknown | Promise<unknown>;
  readonly dispatchAction?: (
    action: CanvasActorAction,
  ) => unknown | Promise<unknown>;
  readonly onRendererError?: (message: string) => void;
  readonly onRendererReady?: () => void;
}

/** Minimal iframe/contentWindow postMessage target abstraction. */
export interface CanvasSandboxFrameTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** Minimal MessageEvent shape consumed by the pure bridge state machine. */
export interface CanvasSandboxMessageEventLike {
  readonly data: unknown;
  readonly origin: string;
  readonly source?: unknown;
}

/** Result returned by `CanvasSandboxBridge.handleMessage`. */
export interface CanvasSandboxInboundResult {
  readonly accepted: boolean;
  readonly code?: CanvasSandboxBridgeErrorCode;
  readonly method?: string;
  readonly requestId?: string;
}

/** Outbound error object included in sandbox RPC responses. */
export interface CanvasSandboxErrorPayload {
  readonly code: CanvasSandboxBridgeErrorCode;
  readonly message: string;
}

/** Options accepted by {@link CanvasSandboxBridge}. */
export interface CanvasSandboxBridgeOptions {
  readonly frame: CanvasSandboxFrameTarget;
  readonly policy: CanvasSandboxBridgePolicy;
  readonly handlers: CanvasSandboxHostHandlers;
  readonly now?: () => number;
}

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_PARAM_DEPTH = 16;
const MAX_PARAM_ENTRIES = 1024;
const DEFAULT_ALLOWED_ORIGINS: readonly string[] = ["null"];
const MAX_ACTION_DISPATCH_RESULT_BYTES = 16 * 1024;
const SANDBOX_BRIDGE_ERROR_CODES: ReadonlySet<string> =
  new Set<CanvasSandboxBridgeErrorCode>([
    "INVALID_MESSAGE",
    "INVALID_ORIGIN",
    "INVALID_SOURCE",
    "INVALID_SESSION",
    "NOT_READY",
    "UNKNOWN_METHOD",
    "CAPABILITY_DENIED",
    "PAYLOAD_TOO_LARGE",
    "INVALID_PARAMS",
    "PATH_FORBIDDEN",
    "RATE_LIMITED",
    "TIMEOUT",
    "METHOD_UNAVAILABLE",
    "HANDLER_ERROR",
    "DISPOSED",
  ]);

const METHOD_CAPABILITIES: Readonly<
  Record<CanvasSandboxMethod, CanvasSandboxCapability>
> = {
  "node.get": "node.read",
  "node.update": "node.write",
  "vault.read": "vault.read",
  "media.resolve": "media.read",
  "approval.request": "approval.request",
  "export.request": "export.request",
  "action.dispatch": "action.dispatch",
};

let fallbackSessionCounter = 0;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > MAX_PARAM_DEPTH + 2) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  if (!isPlainRecord(value)) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenKeys(child, depth + 1)) {
      return true;
    }
  }
  return false;
}

function isSafeJsonValue(value: unknown, depth = 0): boolean {
  if (depth > MAX_PARAM_DEPTH) {
    return false;
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return true;
  }
  if (typeof value === "string") {
    return value.length <= 1_000_000;
  }
  if (Array.isArray(value)) {
    return (
      value.length <= MAX_PARAM_ENTRIES &&
      value.every((item) => isSafeJsonValue(item, depth + 1))
    );
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length > MAX_PARAM_ENTRIES) {
      return false;
    }
    return entries.every(
      ([key, child]) =>
        key.length > 0 &&
        key.length <= 128 &&
        !FORBIDDEN_KEYS.has(key) &&
        isSafeJsonValue(child, depth + 1),
    );
  }
  return false;
}

function utf8ByteLength(value: unknown): number {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
  if (serialized === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  return new TextEncoder().encode(serialized).length;
}

function generateSessionId(nodeId: string): string {
  const random =
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `fallback-${++fallbackSessionCounter}`;
  return `canvas-sandbox:${nodeId}:${random}`.slice(0, 128);
}

/**
 * Checks whether a media URL is a scoped local `kveria-media://` URL and not a
 * remote asset or path traversal vector.
 *
 * @param value Candidate media URL.
 * @returns `true` for safe local `kveria-media://` URLs.
 */
export function isSafeCanvasMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (
    value.length === 0 ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f\s"'<>\\]/.test(value)
  ) {
    return false;
  }
  if (!value.startsWith("kveria-media://")) {
    return false;
  }
  const rest = value.slice("kveria-media://".length);
  const segments = rest.split("/");
  if (segments.length < 3) {
    return false;
  }
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      /[?#]/.test(segment)
    ) {
      return false;
    }
  }
  return true;
}

interface SandboxRequestEnvelope {
  readonly channel: typeof CANVAS_SANDBOX_CHANNEL;
  readonly kind: "request";
  readonly session: string;
  readonly id: string;
  readonly method: CanvasSandboxMethod;
  readonly params: Record<string, unknown>;
}

/**
 * Pure host-side postMessage/JSON-RPC bridge enforcing origin/source/session,
 * capability grants, payload size/depth, rate limits, per-request timeouts and
 * lifecycle teardown for sandboxed iframe Canvas renderers.
 */
export class CanvasSandboxBridge {
  private readonly frame: CanvasSandboxFrameTarget;
  private readonly postToFrameTarget: (
    message: unknown,
    targetOrigin: string,
  ) => void;
  private readonly policy: Required<
    Pick<
      CanvasSandboxBridgePolicy,
      | "timeoutMs"
      | "maxPayloadBytes"
      | "maxMessagesPerSecond"
      | "allowedOrigins"
    >
  > &
    CanvasSandboxBridgePolicy;
  private readonly handlers: CanvasSandboxHostHandlers;
  private readonly now: () => number;
  private readonly sessionId: string;
  private readonly capabilitySet: ReadonlySet<CanvasSandboxCapability>;
  private readonly messageTimestamps: number[] = [];
  private active = false;
  private disposed = false;

  /**
   * Creates a bridge bound to one iframe target and node policy.
   *
   * @param options Frame target, policy, host handlers and clock hook.
   */
  constructor(options: CanvasSandboxBridgeOptions) {
    this.frame = options.frame;
    this.postToFrameTarget = options.frame.postMessage.bind(options.frame);
    this.handlers = options.handlers;
    this.now = options.now ?? (() => Date.now());
    this.policy = {
      ...options.policy,
      timeoutMs:
        options.policy.timeoutMs ??
        CANVAS_NODE_REGISTRY_LIMITS.defaultSandboxTimeoutMs,
      maxPayloadBytes:
        options.policy.maxPayloadBytes ??
        CANVAS_NODE_REGISTRY_LIMITS.defaultSandboxPayloadBytes,
      maxMessagesPerSecond:
        options.policy.maxMessagesPerSecond ??
        CANVAS_NODE_REGISTRY_LIMITS.defaultSandboxMessagesPerSecond,
      allowedOrigins: options.policy.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS,
    };
    this.sessionId =
      options.policy.sessionId ?? generateSessionId(options.policy.nodeId);
    this.capabilitySet = new Set(options.policy.capabilities);
  }

  /** Returns the opaque session id echoed by the renderer on requests. */
  getSessionId(): string {
    return this.sessionId;
  }

  /** Returns whether this bridge has been disposed. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Activates the bridge and sends the init event (session + granted
   * capabilities only; node data must be requested via `node.get`).
   */
  start(): void {
    if (this.disposed || this.active) {
      return;
    }
    this.active = true;
    this.postMessage({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "event",
      event: "init",
      session: this.sessionId,
      payload: {
        protocolVersion: 1,
        nodeId: this.policy.nodeId,
        capabilities: [...this.capabilitySet].sort(),
      },
    });
  }

  /**
   * Sends a host-originated event to the sandboxed renderer.
   *
   * @param event Event name.
   * @param payload Optional JSON-safe payload.
   */
  notify(event: string, payload: unknown): void {
    if (this.disposed || !this.active || !SAFE_ID_RE.test(event)) {
      return;
    }
    if (!isSafeJsonValue(payload)) {
      return;
    }
    this.postMessage({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "event",
      event,
      session: this.sessionId,
      payload,
    });
  }

  /**
   * Handles one inbound `message` event from the iframe, validating source,
   * origin, channel, session, payload limits, rate limit and capability grant
   * before invoking host-mediated handlers.
   *
   * @param event MessageEvent-like object from the window listener.
   * @returns Accepted/rejected outcome for observability and tests.
   */
  handleMessage(
    event: CanvasSandboxMessageEventLike,
  ): CanvasSandboxInboundResult {
    if (this.disposed) {
      return { accepted: false, code: "DISPOSED" };
    }
    if (
      !this.policy.allowedOrigins.includes(event.origin) ||
      event.origin !== "null"
    ) {
      return { accepted: false, code: "INVALID_ORIGIN" };
    }
    if (event.source === undefined || event.source !== this.frame) {
      return { accepted: false, code: "INVALID_SOURCE" };
    }
    const raw = event.data;
    if (!isPlainRecord(raw)) {
      return { accepted: false, code: "INVALID_MESSAGE" };
    }
    if (raw.channel !== CANVAS_SANDBOX_CHANNEL) {
      return { accepted: false, code: "INVALID_MESSAGE" };
    }
    if (hasForbiddenKeys(raw)) {
      return { accepted: false, code: "INVALID_MESSAGE" };
    }
    if (raw.session !== this.sessionId) {
      return { accepted: false, code: "INVALID_SESSION" };
    }
    if (!this.active) {
      return { accepted: false, code: "NOT_READY" };
    }
    if (raw.kind === "event") {
      if (typeof raw.event !== "string" || !SAFE_ID_RE.test(raw.event)) {
        return { accepted: false, code: "INVALID_MESSAGE" };
      }
      if (raw.event === "error") {
        const message =
          typeof raw.message === "string"
            ? raw.message.slice(0, 512)
            : "Sandboxed renderer reported an error.";
        this.handlers.onRendererError?.(message);
      } else if (raw.event === "ready") {
        this.handlers.onRendererReady?.();
      }
      return { accepted: true };
    }
    if (raw.kind !== "request") {
      return { accepted: false, code: "INVALID_MESSAGE" };
    }
    if (typeof raw.id !== "string" || !SAFE_ID_RE.test(raw.id)) {
      return { accepted: false, code: "INVALID_MESSAGE" };
    }
    const requestId = raw.id;
    const payloadBytes = utf8ByteLength(raw);
    if (payloadBytes > this.policy.maxPayloadBytes) {
      this.sendError(requestId, {
        code: "PAYLOAD_TOO_LARGE",
        message: `Sandbox request exceeds ${this.policy.maxPayloadBytes} bytes.`,
      });
      return {
        accepted: false,
        code: "PAYLOAD_TOO_LARGE",
        requestId,
      };
    }
    const rate = this.consumeRateLimit();
    if (!rate) {
      this.sendError(requestId, {
        code: "RATE_LIMITED",
        message: "Sandbox request rate limit exceeded.",
      });
      return { accepted: false, code: "RATE_LIMITED", requestId };
    }
    if (
      typeof raw.method !== "string" ||
      !(CANVAS_SANDBOX_METHODS as readonly string[]).includes(raw.method)
    ) {
      this.sendError(requestId, {
        code: "UNKNOWN_METHOD",
        message: `Unsupported sandbox method "${String(raw.method)}".`,
      });
      return { accepted: false, code: "UNKNOWN_METHOD", requestId };
    }
    const method = raw.method as CanvasSandboxMethod;
    const rawParams = raw.params === undefined ? {} : raw.params;
    if (!isPlainRecord(rawParams)) {
      this.sendError(requestId, {
        code: "INVALID_PARAMS",
        message: "Sandbox request params must be an object.",
      });
      return { accepted: false, code: "INVALID_PARAMS", method, requestId };
    }
    if (hasForbiddenKeys(rawParams) || !isSafeJsonValue(rawParams)) {
      this.sendError(requestId, {
        code: "INVALID_PARAMS",
        message: "Sandbox request params must be safe JSON.",
      });
      return { accepted: false, code: "INVALID_PARAMS", method, requestId };
    }
    const requiredCapability = METHOD_CAPABILITIES[method];
    if (!this.capabilitySet.has(requiredCapability)) {
      this.sendError(requestId, {
        code: "CAPABILITY_DENIED",
        message: `Sandbox capability "${requiredCapability}" is not granted.`,
      });
      return {
        accepted: false,
        code: "CAPABILITY_DENIED",
        method,
        requestId,
      };
    }
    const envelope: SandboxRequestEnvelope = {
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "request",
      session: this.sessionId,
      id: requestId,
      method,
      params: rawParams,
    };
    void this.dispatch(envelope);
    return { accepted: true, method, requestId };
  }

  /** Tears down the bridge; subsequent messages and notifications are ignored. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.active = false;
    this.messageTimestamps.length = 0;
  }

  private consumeRateLimit(): boolean {
    const timestamp = this.now();
    const windowStart = timestamp - 1000;
    while (
      this.messageTimestamps.length > 0 &&
      (this.messageTimestamps[0] ?? timestamp) <= windowStart
    ) {
      this.messageTimestamps.shift();
    }
    if (this.messageTimestamps.length >= this.policy.maxMessagesPerSecond) {
      return false;
    }
    this.messageTimestamps.push(timestamp);
    return true;
  }

  private postMessage(message: unknown): void {
    try {
      // Sandboxed iframes have an opaque "null" origin because
      // `sandbox="allow-scripts"` omits `allow-same-origin`; the wildcard
      // target is therefore required. Confidentiality is enforced by
      // source-window, opaque-origin, session, capability and payload checks
      // in `handleMessage`.
      this.postToFrameTarget(message, "*");
    } catch {
      // Detached iframe/contentWindow: ignore outbound delivery failures.
    }
  }

  private sendResponse(requestId: string, result: unknown): void {
    if (this.disposed) {
      return;
    }
    this.postMessage({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "response",
      session: this.sessionId,
      id: requestId,
      ok: true,
      result,
    });
  }

  private sendError(requestId: string, error: CanvasSandboxErrorPayload): void {
    if (this.disposed) {
      return;
    }
    this.postMessage({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "response",
      session: this.sessionId,
      id: requestId,
      ok: false,
      error,
    });
  }

  private async dispatch(envelope: SandboxRequestEnvelope): Promise<void> {
    try {
      const result = await this.withTimeout(
        this.invokeHandler(envelope),
        this.policy.timeoutMs,
      );
      this.sendResponse(envelope.id, result);
    } catch (error: unknown) {
      if (error instanceof SandboxMethodError) {
        this.sendError(envelope.id, {
          code: error.code,
          message: error.message,
        });
        return;
      }
      const explicitCode =
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        typeof (error as { readonly code?: unknown }).code === "string"
          ? ((error as { readonly code: string }).code as string)
          : undefined;
      if (
        explicitCode !== undefined &&
        SANDBOX_BRIDGE_ERROR_CODES.has(explicitCode)
      ) {
        this.sendError(envelope.id, {
          code: explicitCode as CanvasSandboxBridgeErrorCode,
          message:
            error instanceof Error
              ? error.message.slice(0, 512)
              : "Host handler failed.",
        });
        return;
      }
      this.sendError(envelope.id, {
        code: "HANDLER_ERROR",
        message:
          error instanceof Error
            ? error.message.slice(0, 512)
            : "Host handler failed.",
      });
    }
  }

  private async invokeHandler(
    envelope: SandboxRequestEnvelope,
  ): Promise<unknown> {
    switch (envelope.method) {
      case "node.get": {
        if (this.handlers.getNode === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "node.get unavailable.",
          );
        }
        return await this.handlers.getNode();
      }
      case "node.update": {
        if (this.handlers.updateNode === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "node.update unavailable.",
          );
        }
        const patch = envelope.params.patch;
        if (!isPlainRecord(patch) || !isSafeJsonValue(patch)) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "node.update requires a safe JSON patch object.",
          );
        }
        const outcome = await this.handlers.updateNode(patch);
        if (outcome !== undefined && outcome.ok === false) {
          throw new SandboxMethodError(
            "HANDLER_ERROR",
            outcome.error ?? "Node update rejected.",
          );
        }
        return { ok: true };
      }
      case "vault.read": {
        if (this.handlers.vaultRead === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "vault.read unavailable.",
          );
        }
        const path = envelope.params.path;
        if (!isSafeRelativeVaultPath(path)) {
          throw new SandboxMethodError(
            "PATH_FORBIDDEN",
            "vault.read requires a safe Vault-relative path.",
          );
        }
        const sourceRefId = envelope.params.sourceRefId;
        if (
          sourceRefId !== undefined &&
          (typeof sourceRefId !== "string" || !SAFE_ID_RE.test(sourceRefId))
        ) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "vault.read sourceRefId must be a safe identifier.",
          );
        }
        return await this.handlers.vaultRead({
          path,
          ...(typeof sourceRefId === "string" ? { sourceRefId } : {}),
        });
      }
      case "media.resolve": {
        if (this.handlers.resolveMedia === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "media.resolve unavailable.",
          );
        }
        const path = envelope.params.path;
        if (!isSafeRelativeVaultPath(path)) {
          throw new SandboxMethodError(
            "PATH_FORBIDDEN",
            "media.resolve requires a safe Vault-relative path.",
          );
        }
        const sourceRefId = envelope.params.sourceRefId;
        if (
          sourceRefId !== undefined &&
          (typeof sourceRefId !== "string" || !SAFE_ID_RE.test(sourceRefId))
        ) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "media.resolve sourceRefId must be a safe identifier.",
          );
        }
        const result = await this.handlers.resolveMedia({
          path,
          ...(typeof sourceRefId === "string" ? { sourceRefId } : {}),
        });
        const url =
          isPlainRecord(result) && typeof result.url === "string"
            ? result.url
            : result;
        if (!isSafeCanvasMediaUrl(url)) {
          throw new SandboxMethodError(
            "HANDLER_ERROR",
            "media.resolve must return a scoped kveria-media:// URL.",
          );
        }
        return { url };
      }
      case "approval.request": {
        if (this.handlers.requestApproval === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "approval.request unavailable.",
          );
        }
        const title = envelope.params.title;
        const reason = envelope.params.reason;
        if (
          (title !== undefined &&
            (typeof title !== "string" || title.length > 512)) ||
          (reason !== undefined &&
            (typeof reason !== "string" || reason.length > 1024))
        ) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "approval.request title/reason must be bounded strings.",
          );
        }
        return await this.handlers.requestApproval({
          ...(typeof title === "string" ? { title } : {}),
          ...(typeof reason === "string" ? { reason } : {}),
        });
      }
      case "export.request": {
        if (this.handlers.requestExport === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "export.request unavailable.",
          );
        }
        const format = envelope.params.format;
        if (
          format !== undefined &&
          (typeof format !== "string" ||
            !(CANVAS_NODE_EXPORT_FORMATS as readonly string[]).includes(format))
        ) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "export.request format is not supported.",
          );
        }
        return await this.handlers.requestExport({
          ...(typeof format === "string" ? { format } : {}),
        });
      }
      case "action.dispatch": {
        if (this.handlers.dispatchAction === undefined) {
          throw new SandboxMethodError(
            "METHOD_UNAVAILABLE",
            "action.dispatch unavailable.",
          );
        }
        for (const key of Object.keys(envelope.params)) {
          if (key !== "action") {
            throw new SandboxMethodError(
              "INVALID_PARAMS",
              `action.dispatch does not accept param "${key}".`,
            );
          }
        }
        if (envelope.params.action === undefined) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            "action.dispatch requires an action object.",
          );
        }
        const validated = validateCanvasActorAction(envelope.params.action, {
          allowSelf: true,
          path: "action.dispatch.action",
        });
        if (!validated.valid || validated.action === null) {
          throw new SandboxMethodError(
            "INVALID_PARAMS",
            validated.errors[0] ?? "Invalid actor action.",
          );
        }
        const outcome = await this.handlers.dispatchAction(validated.action);
        if (outcome === undefined) {
          return { ok: true };
        }
        if (!isPlainRecord(outcome)) {
          throw new SandboxMethodError(
            "HANDLER_ERROR",
            "action.dispatch handler must return a result summary object.",
          );
        }
        if (outcome.ok !== true) {
          const rawError = outcome.error;
          const message =
            typeof rawError === "string"
              ? rawError
              : isPlainRecord(rawError) && typeof rawError.message === "string"
                ? rawError.message
                : "Action dispatch rejected.";
          throw new SandboxMethodError("HANDLER_ERROR", message.slice(0, 512));
        }
        const summary: Record<string, unknown> = { ok: true };
        if (typeof outcome.applied === "boolean") {
          summary.applied = outcome.applied;
        }
        if (
          typeof outcome.appliedCount === "number" &&
          Number.isFinite(outcome.appliedCount)
        ) {
          summary.appliedCount = outcome.appliedCount;
        }
        if (outcome.effects !== undefined) {
          summary.effects = outcome.effects;
        }
        if (
          !isSafeJsonValue(summary) ||
          utf8ByteLength(summary) > MAX_ACTION_DISPATCH_RESULT_BYTES
        ) {
          throw new SandboxMethodError(
            "HANDLER_ERROR",
            "action.dispatch result summary exceeds bounds.",
          );
        }
        return summary;
      }
    }
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(
          new SandboxMethodError(
            "TIMEOUT",
            `Sandbox request timed out after ${timeoutMs} ms.`,
          ),
        );
      }, timeoutMs);
      promise.then(
        (value) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          reject(
            error instanceof Error
              ? error
              : new SandboxMethodError("HANDLER_ERROR", String(error)),
          );
        },
      );
    });
  }
}

class SandboxMethodError extends Error {
  readonly code: CanvasSandboxBridgeErrorCode;

  constructor(code: CanvasSandboxBridgeErrorCode, message: string) {
    super(message);
    this.name = "SandboxMethodError";
    this.code = code;
  }
}
