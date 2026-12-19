/**
 * Deterministic, browser-safe Canvas Actor/Entity world simulation.
 *
 * Evaluates per-node actor behavior DSL/plugin outputs on fixed quantized ticks
 * over derived motion frames, applies bounded runtime overrides/world variables/
 * events/action logs, queues host effects and supports deterministic replay.
 * The canonical document is never mutated and all runtime state is ephemeral.
 */
import {
  CANVAS_ACTOR_EXTENSION_KEY,
  CANVAS_ACTOR_LIMITS,
  CANVAS_ACTOR_WORLD_EXTENSION_KEY,
} from "./limits.ts";
import type {
  CanvasActorAction,
  CanvasActorConfig,
  CanvasActorNodeProperty,
  CanvasActorNodePropertyValue,
  CanvasActorWorldConfig,
  CanvasDocument,
  CanvasExtensionBag,
  CanvasJsonValue,
  CanvasMotionFrame,
  CanvasNode,
} from "./types.ts";
import { CanvasDocumentError } from "./types.ts";
import {
  CANVAS_MOTION_FRAME_EXTENSION_KEY,
  evaluateCanvasMotion,
} from "./motion.ts";
import {
  executeCanvasBehaviorProgram,
  normalizeCanvasBehaviorResult,
  type CanvasBehaviorDiagnostic,
  type CanvasBehaviorEvent,
  type CanvasBehaviorResult,
  type CanvasBehaviorSelfSnapshot,
} from "./actor-behavior-dsl.ts";
import {
  assertValidCanvasDocument,
  canvasUtf8ByteLength,
  isValidCanvasId,
  isValidCanvasMotionPropertyValue,
  validateCanvasActorAction,
  validateCanvasActorJsonValue,
  type CanvasActorActionValidationOptions,
} from "./validation.ts";

/** Plugin behavior output event shape accepted by the actor world. */
export interface CanvasPluginBehaviorEvent {
  readonly name: string;
  readonly payload?: unknown;
}

/** Plugin behavior output envelope accepted keyed by actor node id. */
export interface CanvasPluginBehaviorOutput {
  readonly state?: Readonly<Record<string, unknown>>;
  readonly action?: Readonly<Record<string, unknown>>;
  readonly actions?: readonly Readonly<Record<string, unknown>>[];
  readonly events?: readonly CanvasPluginBehaviorEvent[];
}

/** Per-tick context supplied to a dynamic plugin behavior resolver. */
export interface CanvasPluginBehaviorResolverContext {
  /** Actor node id. */
  readonly nodeId: string;
  /** Quantized simulation tick index. */
  readonly tick: number;
  /** Tick timestamp in milliseconds. */
  readonly timeMs: number;
  /** Timeline frame index at the tick timestamp. */
  readonly frame: number;
  /** Timeline frame rate. */
  readonly fps: number;
  /** Timeline duration in milliseconds. */
  readonly durationMs: number;
  /** Tick delta in milliseconds (`0` on tick 0). */
  readonly dtMs: number;
  /** Behavior PRNG seed (defaults to `1`). */
  readonly seed: number;
  /** Read-only self snapshot for the actor at tick start. */
  readonly self: CanvasBehaviorSelfSnapshot;
  /** Read-only world variables snapshot at tick start. */
  readonly world: Readonly<Record<string, CanvasJsonValue>>;
  /** Events delivered to the actor at tick start. */
  readonly events: readonly CanvasBehaviorEvent[];
}

/** Options accepted by {@link CanvasActorWorld} / `createCanvasActorWorld`. */
export interface CanvasActorWorldOptions {
  /** Optional initial simulation time in milliseconds. */
  readonly initialTimeMs?: number;
  /** Optional live plugin generator outputs keyed by generator node id. */
  readonly pluginOutputs?: Readonly<Record<string, unknown>>;
  /** Optional live plugin generator outputs provider read per evaluation. */
  readonly pluginOutputsResolver?: () =>
    Readonly<Record<string, unknown>> | undefined;
  /** Optional plugin behavior outputs keyed by actor node id. */
  readonly pluginBehaviorOutputs?: Readonly<Record<string, unknown>>;
  /** Optional retained external action log restored for deterministic replay. */
  readonly initialActionLog?: readonly CanvasActorActionLogEntry[];
  /** Optional synchronous per-tick plugin behavior output resolver. */
  readonly pluginBehaviorResolver?: (
    context: CanvasPluginBehaviorResolverContext,
  ) => unknown;
}

/** Structured actor-world runtime error. */
export interface CanvasActorWorldError {
  readonly code: string;
  readonly message: string;
  readonly errors?: readonly string[];
}

/** Structured actor diagnostic retained in a bounded ring buffer. */
export interface CanvasActorDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly tick: number;
  readonly timeMs: number;
  readonly nodeId?: string;
  readonly line?: number;
  readonly column?: number;
}

/** Timeline host effect emitted by actor/control actions. */
export interface CanvasActorTimelineEffect {
  readonly kind: "timeline";
  readonly action: "play" | "pause" | "toggle" | "seek" | "gotoFrame";
  readonly tick: number;
  readonly timeMs: number;
  readonly sourceNodeId?: string;
  readonly seekTimeMs?: number;
  readonly frame?: number;
}

/** Camera focus host effect emitted by actor/control actions. */
export interface CanvasActorCameraEffect {
  readonly kind: "camera";
  readonly target: string;
  readonly tick: number;
  readonly timeMs: number;
  readonly sourceNodeId?: string;
  readonly zoom?: number;
  readonly durationMs?: number;
}

/** Generator rerun host effect emitted by actor/control actions. */
export interface CanvasActorGeneratorRerunEffect {
  readonly kind: "generator.rerun";
  readonly target: string;
  readonly tick: number;
  readonly timeMs: number;
  readonly sourceNodeId?: string;
}

/** Ordered host effect union queued by `CanvasActorWorld`. */
export type CanvasActorEffect =
  | CanvasActorTimelineEffect
  | CanvasActorCameraEffect
  | CanvasActorGeneratorRerunEffect;

/** Serializable snapshot of one node's persistent runtime overrides. */
export interface CanvasActorNodeOverride {
  readonly nodeId: string;
  readonly visible?: boolean;
  readonly properties?: Readonly<
    Partial<Record<CanvasActorNodeProperty, CanvasActorNodePropertyValue>>
  >;
  readonly dataPatch?: Readonly<Record<string, CanvasJsonValue>>;
  readonly collapsed?: boolean;
}

/** Retained external action log entry used for deterministic replay. */
export interface CanvasActorActionLogEntry {
  readonly tick: number;
  readonly timeMs: number;
  readonly action: CanvasActorAction;
  readonly sourceNodeId?: string;
  readonly source?: string;
}

/** Options accepted by {@link CanvasActorWorld.dispatchAction}. */
export interface CanvasActorDispatchOptions {
  /** Optional source node id used to resolve `"self"` and gate controls. */
  readonly sourceNodeId?: string;
  /** Optional safe source label recorded in the action log. */
  readonly source?: string;
  /** Optional time to advance/replay to before dispatching the action. */
  readonly atTimeMs?: number;
}

/** Structured result returned by {@link CanvasActorWorld.dispatchAction}. */
export interface CanvasActorDispatchResult {
  readonly ok: boolean;
  readonly applied: boolean;
  readonly appliedCount: number;
  readonly effects: readonly CanvasActorEffect[];
  readonly error?: CanvasActorWorldError;
}

/** Bounded runtime state snapshot returned by `getStateSnapshot`. */
export interface CanvasActorStateSnapshot {
  readonly tick: number;
  readonly timeMs: number;
  readonly tickRate: number;
  readonly dtMs: number;
  readonly durationMs: number;
  readonly initialized: boolean;
  readonly states: Readonly<
    Record<string, Readonly<Record<string, CanvasJsonValue>>>
  >;
  readonly activeActorIds: readonly string[];
  readonly world: Readonly<Record<string, CanvasJsonValue>>;
  readonly overrides: readonly CanvasActorNodeOverride[];
  readonly pendingEvents: readonly CanvasBehaviorEvent[];
  readonly pendingEventCount: number;
  readonly actionLog: readonly CanvasActorActionLogEntry[];
  readonly actionLogCount: number;
  readonly actionLogLimit: number;
  readonly effectCount: number;
  readonly diagnostics: readonly CanvasActorDiagnostic[];
  readonly disposed: boolean;
}

/** Derived motion frame enriched with actor runtime metadata. */
export interface CanvasActorFrame extends CanvasMotionFrame {
  readonly actorTick: number;
  readonly actorTimeMs: number;
  readonly actorDiagnostics: readonly CanvasActorDiagnostic[];
  readonly actorEffects: readonly CanvasActorEffect[];
}

/** Listener notified after actor-world state mutations. */
export type CanvasActorWorldListener = (
  snapshot: CanvasActorStateSnapshot,
) => void;

interface ActorEntry {
  readonly node: CanvasNode;
  readonly config: CanvasActorConfig;
}

interface InternalNodeOverride {
  visible?: boolean;
  properties?: Partial<
    Record<CanvasActorNodeProperty, CanvasActorNodePropertyValue>
  >;
  dataPatch?: Record<string, CanvasJsonValue>;
  collapsed?: boolean;
}

interface ActionProcessingContext {
  readonly tick: number;
  readonly timeMs: number;
  readonly stopOnError: boolean;
}

interface PrimitiveActionResult {
  readonly ok: boolean;
  readonly effect?: CanvasActorEffect;
  readonly error?: CanvasActorWorldError;
}

interface ActionTreeOutcome {
  readonly ok: boolean;
  readonly appliedCount: number;
  readonly effects: readonly CanvasActorEffect[];
  readonly error?: CanvasActorWorldError;
}

const SAFE_SOURCE_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function clonePlainValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const items = value as readonly unknown[];
    return items.map((item) => clonePlainValue(item)) as T;
  }
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }
    out[key] = clonePlainValue(record[key]);
  }
  return out as T;
}

function cloneJsonRecord(
  value: Readonly<Record<string, CanvasJsonValue>> | undefined,
): Record<string, CanvasJsonValue> {
  if (value === undefined) {
    return {};
  }
  return clonePlainValue(value) as Record<string, CanvasJsonValue>;
}

function cloneEvent(event: CanvasBehaviorEvent): CanvasBehaviorEvent {
  return {
    name: event.name,
    ...(event.payload !== undefined
      ? { payload: clonePlainValue(event.payload) }
      : {}),
    ...(event.sourceNodeId !== undefined
      ? { sourceNodeId: event.sourceNodeId }
      : {}),
  };
}

function cloneEffect(effect: CanvasActorEffect): CanvasActorEffect {
  return { ...effect };
}

function isActorConfigActive(
  config: CanvasActorConfig,
  timeMs: number,
): boolean {
  if (config.enabled === false) {
    return false;
  }
  const spawnAtMs = config.lifecycle?.spawnAtMs ?? 0;
  const despawnAtMs = config.lifecycle?.despawnAtMs ?? Number.POSITIVE_INFINITY;
  return timeMs >= spawnAtMs && timeMs < despawnAtMs;
}

function errorResult(
  code: string,
  message: string,
  errors?: readonly string[],
): CanvasActorWorldError {
  return {
    code,
    message,
    ...(errors !== undefined ? { errors } : {}),
  };
}

/**
 * Deterministic Canvas actor/entity world simulation over a validated document.
 *
 * Time complexity: `O(A * S + P)` per simulation tick over `A` active actors,
 * `S` behavior steps and `P` processed actions. Space complexity: `O(T + L)`
 * for bounded per-actor state `T` and retained action log `L`.
 */
export class CanvasActorWorld {
  /** Fixed simulation tick rate clamped to `1..60`. */
  public readonly tickRate: number;
  /** Fixed tick delta in milliseconds (`1000 / tickRate`). */
  public readonly dtMs: number;
  /** Timeline duration in milliseconds (0 when absent). */
  public readonly durationMs: number;
  /** Timeline frame rate used for behavior `frame`/`fps` inputs. */
  public readonly fps: number;

  private readonly document: CanvasDocument;
  private readonly actorEntries: readonly ActorEntry[];
  private readonly actorById: ReadonlyMap<string, ActorEntry>;
  private readonly nodeById: ReadonlyMap<string, CanvasNode>;
  private readonly initialWorldVariables: Record<string, CanvasJsonValue>;
  private readonly maxActionsPerTick: number;
  private readonly maxEventsPerTick: number;
  private readonly pluginOutputs: Readonly<Record<string, unknown>>;
  private readonly pluginOutputsResolver:
    (() => Readonly<Record<string, unknown>> | undefined) | undefined;
  private readonly pluginBehaviorOutputs: Readonly<Record<string, unknown>>;
  private readonly pluginBehaviorResolver:
    ((context: CanvasPluginBehaviorResolverContext) => unknown) | undefined;
  private readonly actionValidationOptions: CanvasActorActionValidationOptions;
  private readonly listeners = new Set<CanvasActorWorldListener>();

  private states = new Map<string, Record<string, CanvasJsonValue>>();
  private worldVariables: Record<string, CanvasJsonValue> = {};
  private overrides = new Map<string, InternalNodeOverride>();
  private pendingEvents: CanvasBehaviorEvent[] = [];
  private diagnostics: CanvasActorDiagnostic[] = [];
  private actionLog: CanvasActorActionLogEntry[] = [];
  private pendingEffects: CanvasActorEffect[] = [];
  private currentTick = -1;
  private currentTimeMs = 0;
  private tickActionsProcessed = 0;
  private lastBaseDocument: CanvasDocument | null = null;
  private disposed = false;

  /**
   * Creates a deterministic actor world bound to a validated document.
   *
   * @param document Valid `.kvcanvas` document.
   * @param options Optional initial time and plugin output maps.
   */
  constructor(document: CanvasDocument, options: CanvasActorWorldOptions = {}) {
    this.document = assertValidCanvasDocument(document);
    const timeline = this.document.timeline;
    this.durationMs = timeline?.durationMs ?? 0;
    this.fps = timeline?.fps ?? 30;
    const worldRaw =
      this.document.extensions?.[CANVAS_ACTOR_WORLD_EXTENSION_KEY];
    const worldConfig: CanvasActorWorldConfig | undefined = isPlainRecord(
      worldRaw,
    )
      ? (worldRaw as unknown as CanvasActorWorldConfig)
      : undefined;
    const rawTickRate =
      worldConfig?.tickRate ??
      timeline?.fps ??
      CANVAS_ACTOR_LIMITS.defaultTickRate;
    this.tickRate = Math.min(
      CANVAS_ACTOR_LIMITS.maxTickRate,
      Math.max(
        CANVAS_ACTOR_LIMITS.minTickRate,
        Math.floor(Number.isFinite(rawTickRate) ? rawTickRate : 30),
      ),
    );
    this.dtMs = 1000 / this.tickRate;
    this.maxActionsPerTick = Math.min(
      CANVAS_ACTOR_LIMITS.maxActionsPerTick,
      Math.max(
        1,
        worldConfig?.maxActionsPerTick ??
          CANVAS_ACTOR_LIMITS.defaultMaxActionsPerTick,
      ),
    );
    this.maxEventsPerTick = Math.min(
      CANVAS_ACTOR_LIMITS.maxEventsPerTick,
      Math.max(
        1,
        worldConfig?.maxEventsPerTick ??
          CANVAS_ACTOR_LIMITS.defaultMaxEventsPerTick,
      ),
    );
    this.initialWorldVariables = cloneJsonRecord(worldConfig?.variables);
    this.pluginOutputs =
      options.pluginOutputs !== undefined ? { ...options.pluginOutputs } : {};
    this.pluginOutputsResolver = options.pluginOutputsResolver;
    this.pluginBehaviorOutputs =
      options.pluginBehaviorOutputs !== undefined
        ? { ...options.pluginBehaviorOutputs }
        : {};
    this.pluginBehaviorResolver = options.pluginBehaviorResolver;
    const entries: ActorEntry[] = [];
    for (const node of this.document.nodes) {
      const rawConfig = node.extensions?.[CANVAS_ACTOR_EXTENSION_KEY];
      if (!isPlainRecord(rawConfig)) {
        continue;
      }
      entries.push({
        node,
        config: rawConfig as unknown as CanvasActorConfig,
      });
    }
    entries.sort((left, right) =>
      left.node.id < right.node.id ? -1 : left.node.id > right.node.id ? 1 : 0,
    );
    this.actorEntries = entries;
    this.actorById = new Map(
      entries.map((entry) => [entry.node.id, entry] as const),
    );
    this.nodeById = new Map(
      this.document.nodes.map((node) => [node.id, node] as const),
    );
    this.actionValidationOptions = {
      document: this.document,
      allowSelf: true,
    };
    this.resetRuntime(false);
    if (options.initialActionLog !== undefined) {
      const entries: CanvasActorActionLogEntry[] = [];
      for (const entry of options.initialActionLog) {
        if (entries.length >= CANVAS_ACTOR_LIMITS.maxActionLogEntries) {
          break;
        }
        if (
          typeof entry !== "object" ||
          entry === null ||
          typeof entry.tick !== "number" ||
          !Number.isInteger(entry.tick) ||
          entry.tick < 0 ||
          typeof entry.timeMs !== "number" ||
          !Number.isFinite(entry.timeMs) ||
          typeof entry.action !== "object" ||
          entry.action === null
        ) {
          continue;
        }
        entries.push({
          tick: entry.tick,
          timeMs: entry.timeMs,
          action: clonePlainValue(entry.action),
          ...(typeof entry.sourceNodeId === "string"
            ? { sourceNodeId: entry.sourceNodeId }
            : {}),
          ...(typeof entry.source === "string" ? { source: entry.source } : {}),
        });
      }
      this.actionLog = entries;
    }
    if (options.initialTimeMs !== undefined) {
      this.advanceTo(options.initialTimeMs);
    }
  }

  /**
   * Advances simulation by one fixed tick (initializing tick 0 with `dtMs=0`
   * when first needed).
   *
   * @returns Bounded state snapshot after the tick.
   */
  step(): CanvasActorStateSnapshot {
    this.assertNotDisposed();
    const nextTick = this.currentTick < 0 ? 0 : this.currentTick + 1;
    if (nextTick > CANVAS_ACTOR_LIMITS.maxSimulationTicks) {
      throw new CanvasDocumentError(
        "LIMIT_EXCEEDED",
        `CanvasActorWorld exceeds ${CANVAS_ACTOR_LIMITS.maxSimulationTicks} simulation ticks.`,
      );
    }
    this.simulateTick(nextTick);
    this.notify();
    return this.getStateSnapshot();
  }

  /**
   * Advances simulation forward to the fixed tick at or before `timeMs`.
   * Backward seeks reset ephemeral state and deterministically replay ticks
   * plus the retained external action log from tick 0.
   *
   * @param timeMs Target time in milliseconds.
   * @returns Bounded state snapshot after reaching the target tick.
   */
  advanceTo(timeMs: number): CanvasActorStateSnapshot {
    this.assertNotDisposed();
    const targetTick = this.computeTargetTick(timeMs);
    if (targetTick > CANVAS_ACTOR_LIMITS.maxSimulationTicks) {
      throw new CanvasDocumentError(
        "LIMIT_EXCEEDED",
        `CanvasActorWorld exceeds ${CANVAS_ACTOR_LIMITS.maxSimulationTicks} simulation ticks.`,
      );
    }
    if (this.currentTick >= 0 && targetTick < this.currentTick) {
      this.resetRuntime(true);
    }
    if (targetTick === this.currentTick) {
      return this.getStateSnapshot();
    }
    this.advanceToTick(targetTick);
    this.notify();
    return this.getStateSnapshot();
  }

  /**
   * Evaluates a deterministic derived motion frame at the current tick time with
   * timeline/generator motion, runtime overrides and lifecycle hiding applied.
   *
   * @returns Derived frame enriched with actor diagnostics/effects metadata.
   */
  evaluateFrame(): CanvasActorFrame {
    this.assertNotDisposed();
    if (this.currentTick < 0) {
      this.advanceToTick(0);
    }
    const tickTime = this.currentTimeMs;
    const baseFrame = evaluateCanvasMotion(this.document, tickTime, {
      pluginOutputs: this.currentPluginOutputs(),
    });
    const derivedDocument = this.applyActorOverridesToFrame(
      baseFrame.document,
      tickTime,
    );
    return {
      ...baseFrame,
      document: derivedDocument,
      actorTick: this.currentTick,
      actorTimeMs: tickTime,
      actorDiagnostics: this.diagnostics.map((item) => ({ ...item })),
      actorEffects: this.pendingEffects.map(cloneEffect),
    };
  }

  /**
   * Validates and atomically dispatches one declarative action from a control
   * or external host, records it in the bounded action log and queues effects.
   *
   * @param action Candidate declarative actor action.
   * @param options Optional source node/label and target time.
   * @returns Structured dispatch result with newly produced effects.
   */
  dispatchAction(
    action: unknown,
    options: CanvasActorDispatchOptions = {},
  ): CanvasActorDispatchResult {
    if (this.disposed) {
      return {
        ok: false,
        applied: false,
        appliedCount: 0,
        effects: [],
        error: errorResult(
          "ACTOR_DISPOSED",
          "CanvasActorWorld has been disposed.",
        ),
      };
    }
    if (options.source !== undefined && !SAFE_SOURCE_RE.test(options.source)) {
      return this.failedDispatch(
        errorResult(
          "ACTOR_INVALID_ACTION",
          "Dispatch source must be a safe token.",
        ),
      );
    }
    if (options.sourceNodeId !== undefined) {
      if (!isValidCanvasId(options.sourceNodeId)) {
        return this.failedDispatch(
          errorResult(
            "ACTOR_INVALID_ACTION",
            "sourceNodeId must be a valid Canvas id.",
          ),
        );
      }
      if (!this.nodeById.has(options.sourceNodeId)) {
        return this.failedDispatch(
          errorResult(
            "ACTOR_MISSING_TARGET",
            `Source node "${options.sourceNodeId}" does not exist.`,
          ),
        );
      }
    }
    if (options.atTimeMs !== undefined) {
      if (
        typeof options.atTimeMs !== "number" ||
        !Number.isFinite(options.atTimeMs)
      ) {
        return this.failedDispatch(
          errorResult(
            "ACTOR_INVALID_ACTION",
            "dispatchAction atTimeMs must be a finite number.",
          ),
        );
      }
      try {
        this.advanceTo(options.atTimeMs);
      } catch (error: unknown) {
        if (error instanceof CanvasDocumentError) {
          return this.failedDispatch(errorResult(error.code, error.message));
        }
        return this.failedDispatch(
          errorResult(
            "ACTOR_RUNTIME_ERROR",
            error instanceof Error ? error.message : "Time advance failed.",
          ),
        );
      }
    } else if (this.currentTick < 0) {
      this.advanceToTick(0);
    }
    if (options.sourceNodeId !== undefined && this.currentTick >= 0) {
      const sourceActor = this.actorById.get(options.sourceNodeId);
      if (
        sourceActor !== undefined &&
        !isActorConfigActive(sourceActor.config, this.currentTimeMs)
      ) {
        return this.failedDispatch(
          errorResult(
            "ACTOR_INACTIVE",
            `Actor "${options.sourceNodeId}" is inactive at the current tick.`,
          ),
        );
      }
    }
    const validated = validateCanvasActorAction(action, {
      ...this.actionValidationOptions,
      path: "action",
    });
    if (!validated.valid || validated.action === null) {
      return this.failedDispatch(
        errorResult(
          "ACTOR_INVALID_ACTION",
          `Invalid actor action: ${validated.errors[0] ?? "invalid action"}`,
          validated.errors,
        ),
      );
    }
    if (this.actionLog.length >= CANVAS_ACTOR_LIMITS.maxActionLogEntries) {
      return this.failedDispatch(
        errorResult(
          "ACTOR_LIMIT_EXCEEDED",
          `External action log exceeds ${CANVAS_ACTOR_LIMITS.maxActionLogEntries} entries.`,
        ),
      );
    }
    const snapshot = this.captureDispatchSnapshot();
    const outcome = this.processActionTree(
      validated.action,
      options.sourceNodeId,
      {
        tick: this.currentTick,
        timeMs: this.currentTimeMs,
        stopOnError: true,
      },
    );
    if (!outcome.ok) {
      this.restoreDispatchSnapshot(snapshot);
      const error =
        outcome.error ??
        errorResult("ACTOR_RUNTIME_ERROR", "Action dispatch failed.");
      this.recordDiagnostic({
        code: error.code,
        message: error.message,
        tick: this.currentTick,
        timeMs: this.currentTimeMs,
        ...(options.sourceNodeId !== undefined
          ? { nodeId: options.sourceNodeId }
          : {}),
      });
      return {
        ok: false,
        applied: false,
        appliedCount: 0,
        effects: [],
        error,
      };
    }
    this.actionLog.push({
      tick: this.currentTick,
      timeMs: this.currentTimeMs,
      action: validated.action,
      ...(options.sourceNodeId !== undefined
        ? { sourceNodeId: options.sourceNodeId }
        : {}),
      ...(options.source !== undefined ? { source: options.source } : {}),
    });
    this.notify();
    return {
      ok: true,
      applied: true,
      appliedCount: outcome.appliedCount,
      effects: outcome.effects,
    };
  }

  /**
   * Returns and clears accumulated timeline/camera/generator rerun effects.
   *
   * @returns Ordered host effects accumulated since the last drain.
   */
  drainEffects(): readonly CanvasActorEffect[] {
    if (this.disposed) {
      return [];
    }
    const drained = this.pendingEffects.map(cloneEffect);
    this.pendingEffects.length = 0;
    return drained;
  }

  /**
   * Resets runtime tick/state/overrides/events/effects while retaining the
   * external action log so the next advance replays logged actions.
   */
  replay(): void {
    this.assertNotDisposed();
    this.resetRuntime(true);
    this.notify();
  }

  /** Resets tick, runtime states, overrides, events, effects and action log. */
  reset(): void {
    this.assertNotDisposed();
    this.resetRuntime(false);
    this.notify();
  }

  /**
   * Returns a bounded cloned snapshot of runtime actor states, world variables,
   * overrides, pending events, action log counts/copy, effects and diagnostics.
   *
   * @returns Immutable runtime snapshot safe to expose to UI/debug panels.
   */
  getStateSnapshot(): CanvasActorStateSnapshot {
    const states: Record<string, Record<string, CanvasJsonValue>> = {};
    for (const entry of this.actorEntries) {
      states[entry.node.id] = cloneJsonRecord(
        this.states.get(entry.node.id) ?? {},
      );
    }
    const activeActorIds = this.actorEntries
      .filter((entry) => isActorConfigActive(entry.config, this.currentTimeMs))
      .map((entry) => entry.node.id);
    const overrides: CanvasActorNodeOverride[] = [];
    for (const [nodeId, override] of [...this.overrides.entries()].sort(
      ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0),
    )) {
      const properties = override.properties;
      const dataPatch = override.dataPatch;
      overrides.push({
        nodeId,
        ...(override.visible !== undefined
          ? { visible: override.visible }
          : {}),
        ...(properties !== undefined && Object.keys(properties).length > 0
          ? { properties: clonePlainValue(properties) }
          : {}),
        ...(dataPatch !== undefined
          ? { dataPatch: cloneJsonRecord(dataPatch) }
          : {}),
        ...(override.collapsed !== undefined
          ? { collapsed: override.collapsed }
          : {}),
      });
    }
    return {
      tick: this.currentTick,
      timeMs: this.currentTimeMs,
      tickRate: this.tickRate,
      dtMs: this.dtMs,
      durationMs: this.durationMs,
      initialized: this.currentTick >= 0,
      states,
      activeActorIds,
      world: cloneJsonRecord(this.worldVariables),
      overrides,
      pendingEvents: this.pendingEvents.map(cloneEvent),
      pendingEventCount: this.pendingEvents.length,
      actionLog: this.actionLog.map((entry) => ({
        tick: entry.tick,
        timeMs: entry.timeMs,
        action: clonePlainValue(entry.action),
        ...(entry.sourceNodeId !== undefined
          ? { sourceNodeId: entry.sourceNodeId }
          : {}),
        ...(entry.source !== undefined ? { source: entry.source } : {}),
      })),
      actionLogCount: this.actionLog.length,
      actionLogLimit: CANVAS_ACTOR_LIMITS.maxActionLogEntries,
      effectCount: this.pendingEffects.length,
      diagnostics: this.diagnostics.map((item) => ({ ...item })),
      disposed: this.disposed,
    };
  }

  /**
   * Subscribes to runtime state updates.
   *
   * @param listener Callback receiving bounded state snapshots.
   * @returns Idempotent unsubscribe callback.
   */
  subscribe(listener: CanvasActorWorldListener): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Disposes the world, clears listeners and rejects further simulation. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.listeners.clear();
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new CanvasDocumentError(
        "INVALID_COMMAND",
        "CanvasActorWorld has been disposed.",
      );
    }
  }

  private resetRuntime(preserveLog: boolean): void {
    this.currentTick = -1;
    this.currentTimeMs = 0;
    this.tickActionsProcessed = 0;
    this.states = new Map();
    for (const entry of this.actorEntries) {
      this.states.set(entry.node.id, cloneJsonRecord(entry.config.state));
    }
    this.worldVariables = cloneJsonRecord(this.initialWorldVariables);
    this.overrides = new Map();
    this.pendingEvents = [];
    this.diagnostics = [];
    this.pendingEffects = [];
    this.lastBaseDocument = null;
    if (!preserveLog) {
      this.actionLog = [];
    }
  }

  private computeTargetTick(timeMs: number): number {
    if (typeof timeMs !== "number" || !Number.isFinite(timeMs)) {
      throw new CanvasDocumentError(
        "INVALID_COMMAND",
        "CanvasActorWorld timeMs must be a finite number.",
      );
    }
    let clamped = Math.max(0, timeMs);
    if (this.document.timeline !== undefined) {
      clamped = Math.min(this.durationMs, clamped);
    } else {
      clamped = Math.min(
        CANVAS_ACTOR_LIMITS.maxSimulationTicks * this.dtMs,
        clamped,
      );
    }
    const tick = Math.floor(clamped / this.dtMs + 1e-9);
    return Math.max(0, tick);
  }

  private timeForTick(tick: number): number {
    return (tick * 1000) / this.tickRate;
  }

  private advanceToTick(targetTick: number): void {
    while (this.currentTick < targetTick) {
      const nextTick = this.currentTick + 1;
      if (nextTick > CANVAS_ACTOR_LIMITS.maxSimulationTicks) {
        throw new CanvasDocumentError(
          "LIMIT_EXCEEDED",
          `CanvasActorWorld exceeds ${CANVAS_ACTOR_LIMITS.maxSimulationTicks} simulation ticks.`,
        );
      }
      this.simulateTick(nextTick);
    }
  }

  private simulateTick(tick: number): void {
    this.currentTick = tick;
    this.currentTimeMs = this.timeForTick(tick);
    this.tickActionsProcessed = 0;
    const dtMs = tick === 0 ? 0 : this.dtMs;
    const tickTime = this.currentTimeMs;
    const frame = Math.floor((tickTime * this.fps) / 1000 + 1e-9);
    const baseFrame = evaluateCanvasMotion(this.document, tickTime, {
      pluginOutputs: this.currentPluginOutputs(),
    });
    this.lastBaseDocument = baseFrame.document;
    const tickEvents = this.pendingEvents.map(cloneEvent);
    this.pendingEvents = [];
    const actionQueue: {
      readonly action: CanvasActorAction;
      readonly sourceNodeId: string;
    }[] = [];
    const maxQueuedActions =
      this.maxActionsPerTick * CANVAS_ACTOR_LIMITS.maxActionSequenceLength;
    for (const entry of this.actorEntries) {
      const nodeId = entry.node.id;
      if (!isActorConfigActive(entry.config, tickTime)) {
        continue;
      }
      const behavior = entry.config.behavior;
      if (behavior === undefined) {
        continue;
      }
      const node =
        baseFrame.document.nodes.find((item) => item.id === nodeId) ??
        entry.node;
      const currentState = this.states.get(nodeId) ?? {};
      const self: CanvasBehaviorSelfSnapshot = {
        id: node.id,
        type: node.type,
        typeVersion: node.typeVersion,
        x: node.position.x,
        y: node.position.y,
        width: node.size.width,
        height: node.size.height,
        data: clonePlainValue(node.data) as Record<string, CanvasJsonValue>,
        state: cloneJsonRecord(currentState),
        tags: [...(entry.config.tags ?? [])],
      };
      let result: CanvasBehaviorResult;
      if (behavior.engine === "dsl") {
        result = executeCanvasBehaviorProgram(
          behavior.program,
          {
            sourceNodeId: nodeId,
            self,
            state: currentState,
            world: this.worldVariables,
            events: tickEvents,
            timeMs: tickTime,
            frame,
            fps: this.fps,
            durationMs: this.durationMs,
            dtMs,
            seed: behavior.seed ?? 1,
          },
          { actionValidationOptions: this.actionValidationOptions },
        );
      } else {
        let rawOutput: unknown;
        if (this.pluginBehaviorResolver !== undefined) {
          try {
            rawOutput = this.pluginBehaviorResolver({
              nodeId,
              tick,
              timeMs: tickTime,
              frame,
              fps: this.fps,
              durationMs: this.durationMs,
              dtMs,
              seed: behavior.seed ?? 1,
              self,
              world: cloneJsonRecord(this.worldVariables),
              events: tickEvents.map(cloneEvent),
            });
          } catch (error: unknown) {
            this.recordDiagnostic({
              code: "ACTOR_RUNTIME_ERROR",
              message: `Plugin behavior resolver failed for node "${nodeId}": ${error instanceof Error ? error.message : "unknown error"}`,
              tick,
              timeMs: tickTime,
              nodeId,
            });
            continue;
          }
        } else if (hasOwn(this.pluginBehaviorOutputs, nodeId)) {
          rawOutput = this.pluginBehaviorOutputs[nodeId];
        }
        if (rawOutput === undefined) {
          this.recordDiagnostic({
            code: "ACTOR_PLUGIN_OUTPUT_MISSING",
            message: `Plugin behavior output for node "${nodeId}" is missing; actor skipped.`,
            tick,
            timeMs: tickTime,
            nodeId,
          });
          continue;
        }
        result = normalizeCanvasBehaviorResult(rawOutput, {
          sourceNodeId: nodeId,
          previousState: currentState,
          actionValidationOptions: this.actionValidationOptions,
        });
      }
      if (!result.ok) {
        for (const diagnostic of result.diagnostics) {
          this.recordBehaviorDiagnostic(diagnostic, {
            tick,
            timeMs: tickTime,
            nodeId,
          });
        }
        continue;
      }
      this.states.set(nodeId, cloneJsonRecord(result.state));
      for (const action of result.actions) {
        if (actionQueue.length >= maxQueuedActions) {
          this.recordDiagnostic({
            code: "ACTOR_LIMIT_EXCEEDED",
            message: `Actor action queue exceeded ${maxQueuedActions} entries.`,
            tick,
            timeMs: tickTime,
            nodeId,
          });
          break;
        }
        actionQueue.push({ action, sourceNodeId: nodeId });
      }
      for (const event of result.events) {
        if (this.pendingEvents.length >= this.maxEventsPerTick) {
          this.recordDiagnostic({
            code: "ACTOR_LIMIT_EXCEEDED",
            message: `Actor world exceeded maxEventsPerTick (${this.maxEventsPerTick}).`,
            tick,
            timeMs: tickTime,
            nodeId,
          });
          break;
        }
        this.pendingEvents.push({
          name: event.name,
          ...(event.payload !== undefined
            ? { payload: clonePlainValue(event.payload) }
            : {}),
          sourceNodeId: event.sourceNodeId ?? nodeId,
        });
      }
    }
    for (const item of actionQueue) {
      if (this.tickActionsProcessed >= this.maxActionsPerTick) {
        this.recordDiagnostic({
          code: "ACTOR_LIMIT_EXCEEDED",
          message: `Actor world exceeded maxActionsPerTick (${this.maxActionsPerTick}).`,
          tick,
          timeMs: tickTime,
          nodeId: item.sourceNodeId,
        });
        break;
      }
      const outcome = this.processActionTree(item.action, item.sourceNodeId, {
        tick,
        timeMs: tickTime,
        stopOnError: false,
      });
      void outcome;
    }
    const loggedEntries = this.actionLog.filter((entry) => entry.tick === tick);
    for (const entry of loggedEntries) {
      this.dispatchLoggedAction(entry, tickTime);
    }
  }

  private dispatchLoggedAction(
    entry: CanvasActorActionLogEntry,
    tickTime: number,
  ): void {
    const snapshot = this.captureDispatchSnapshot();
    const outcome = this.processActionTree(entry.action, entry.sourceNodeId, {
      tick: this.currentTick,
      timeMs: tickTime,
      stopOnError: true,
    });
    if (!outcome.ok) {
      this.restoreDispatchSnapshot(snapshot);
      const error =
        outcome.error ??
        errorResult("ACTOR_RUNTIME_ERROR", "Logged action replay failed.");
      this.recordDiagnostic({
        code: error.code,
        message: error.message,
        tick: this.currentTick,
        timeMs: tickTime,
        ...(entry.sourceNodeId !== undefined
          ? { nodeId: entry.sourceNodeId }
          : {}),
      });
    }
  }

  private recordBehaviorDiagnostic(
    diagnostic: CanvasBehaviorDiagnostic,
    context: {
      readonly tick: number;
      readonly timeMs: number;
      readonly nodeId: string;
    },
  ): void {
    this.recordDiagnostic({
      code: diagnostic.code,
      message: diagnostic.message,
      tick: context.tick,
      timeMs: context.timeMs,
      nodeId: context.nodeId,
      ...(diagnostic.line > 0 ? { line: diagnostic.line } : {}),
      ...(diagnostic.column > 0 ? { column: diagnostic.column } : {}),
    });
  }

  private recordDiagnostic(diagnostic: CanvasActorDiagnostic): void {
    this.diagnostics.push(diagnostic);
    while (this.diagnostics.length > CANVAS_ACTOR_LIMITS.maxDiagnostics) {
      this.diagnostics.shift();
    }
  }

  private failedDispatch(
    error: CanvasActorWorldError,
  ): CanvasActorDispatchResult {
    if (!this.disposed) {
      this.recordDiagnostic({
        code: error.code,
        message: error.message,
        tick: this.currentTick,
        timeMs: this.currentTimeMs,
      });
    }
    return {
      ok: false,
      applied: false,
      appliedCount: 0,
      effects: [],
      error,
    };
  }

  private processActionTree(
    action: CanvasActorAction,
    sourceNodeId: string | undefined,
    context: ActionProcessingContext,
  ): ActionTreeOutcome {
    let appliedCount = 0;
    const effects: CanvasActorEffect[] = [];
    let firstError: CanvasActorWorldError | undefined;
    let aborted = false;
    const walk = (actions: readonly CanvasActorAction[]): void => {
      for (const item of actions) {
        if (aborted) {
          return;
        }
        if (item.type === "sequence") {
          walk(item.actions);
          continue;
        }
        if (this.tickActionsProcessed >= this.maxActionsPerTick) {
          const error = errorResult(
            "ACTOR_LIMIT_EXCEEDED",
            `Actor world exceeded maxActionsPerTick (${this.maxActionsPerTick}).`,
          );
          firstError ??= error;
          if (!context.stopOnError) {
            this.recordDiagnostic({
              code: error.code,
              message: error.message,
              tick: context.tick,
              timeMs: context.timeMs,
              ...(sourceNodeId !== undefined ? { nodeId: sourceNodeId } : {}),
            });
          }
          aborted = true;
          return;
        }
        this.tickActionsProcessed += 1;
        const outcome = this.applyPrimitiveAction(item, sourceNodeId, context);
        if (outcome.ok) {
          appliedCount += 1;
          if (outcome.effect !== undefined) {
            effects.push(outcome.effect);
          }
        } else {
          const error =
            outcome.error ??
            errorResult("ACTOR_RUNTIME_ERROR", "Actor action failed.");
          firstError ??= error;
          if (!context.stopOnError) {
            this.recordDiagnostic({
              code: error.code,
              message: error.message,
              tick: context.tick,
              timeMs: context.timeMs,
              ...(sourceNodeId !== undefined ? { nodeId: sourceNodeId } : {}),
            });
          }
          if (context.stopOnError) {
            aborted = true;
            return;
          }
        }
      }
    };
    if (action.type === "sequence") {
      walk(action.actions);
    } else {
      walk([action]);
    }
    return {
      ok: firstError === undefined,
      appliedCount,
      effects,
      ...(firstError !== undefined ? { error: firstError } : {}),
    };
  }

  private resolveTarget(
    target: string,
    sourceNodeId: string | undefined,
    kind: "node" | "group" | "generator",
  ): { readonly target?: string; readonly error?: CanvasActorWorldError } {
    let resolved = target;
    if (resolved === "self") {
      if (sourceNodeId === undefined || sourceNodeId.length === 0) {
        return {
          error: errorResult(
            "ACTOR_INVALID_ACTION",
            'Action target "self" requires a sourceNodeId.',
          ),
        };
      }
      resolved = sourceNodeId;
    }
    const node = this.nodeById.get(resolved);
    if (node === undefined) {
      return {
        error: errorResult(
          "ACTOR_MISSING_TARGET",
          `Target node "${resolved}" does not exist.`,
        ),
      };
    }
    if (kind === "group" && node.type !== "group") {
      return {
        error: errorResult(
          "ACTOR_INVALID_ACTION",
          `Target node "${resolved}" is not a group node.`,
        ),
      };
    }
    if (kind === "generator" && node.type !== "generator") {
      return {
        error: errorResult(
          "ACTOR_INVALID_ACTION",
          `Target node "${resolved}" is not a generator node.`,
        ),
      };
    }
    return { target: resolved };
  }

  private ensureOverride(nodeId: string): InternalNodeOverride {
    let override = this.overrides.get(nodeId);
    if (override === undefined) {
      override = {};
      this.overrides.set(nodeId, override);
    }
    return override;
  }

  private baseNodeHidden(nodeId: string): boolean {
    const node = this.lastBaseDocument?.nodes.find(
      (item) => item.id === nodeId,
    );
    if (node === undefined) {
      return false;
    }
    const frame = node.extensions?.[CANVAS_MOTION_FRAME_EXTENSION_KEY];
    return isPlainRecord(frame) && frame.hidden === true;
  }

  private effectiveNodeVisible(nodeId: string): boolean {
    const override = this.overrides.get(nodeId);
    if (override?.visible !== undefined) {
      return override.visible;
    }
    return !this.baseNodeHidden(nodeId);
  }

  private effectiveGroupCollapsed(nodeId: string): boolean {
    const override = this.overrides.get(nodeId);
    if (override?.collapsed !== undefined) {
      return override.collapsed;
    }
    const node = this.lastBaseDocument?.nodes.find(
      (item) => item.id === nodeId,
    );
    let collapsed = node?.data.collapsed;
    if (
      override?.dataPatch !== undefined &&
      hasOwn(override.dataPatch, "collapsed")
    ) {
      collapsed = override.dataPatch.collapsed;
    }
    return collapsed === true;
  }

  private applyWorldVariables(next: Record<string, CanvasJsonValue>): boolean {
    if (
      canvasUtf8ByteLength(JSON.stringify(next)) >
      CANVAS_ACTOR_LIMITS.maxWorldBytes
    ) {
      return false;
    }
    this.worldVariables = next;
    return true;
  }

  private pushPendingEffect(
    effect: CanvasActorEffect,
  ): CanvasActorWorldError | undefined {
    if (this.pendingEffects.length >= CANVAS_ACTOR_LIMITS.maxPendingEffects) {
      return errorResult(
        "ACTOR_LIMIT_EXCEEDED",
        `Actor world pending effects exceed ${CANVAS_ACTOR_LIMITS.maxPendingEffects} entries.`,
      );
    }
    this.pendingEffects.push(effect);
    return undefined;
  }

  private applyPrimitiveAction(
    action: CanvasActorAction,
    sourceNodeId: string | undefined,
    context: ActionProcessingContext,
  ): PrimitiveActionResult {
    switch (action.type) {
      case "node.show":
      case "node.hide":
      case "node.toggle": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "node",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        const override = this.ensureOverride(resolved.target);
        if (action.type === "node.show") {
          override.visible = true;
        } else if (action.type === "node.hide") {
          override.visible = false;
        } else {
          override.visible = !this.effectiveNodeVisible(resolved.target);
        }
        return { ok: true };
      }
      case "node.setProperty": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "node",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        if (
          !isValidCanvasMotionPropertyValue(
            "node",
            action.property,
            action.value,
          )
        ) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_INVALID_ACTION",
              `Invalid value for node property "${action.property}".`,
            ),
          };
        }
        const override = this.ensureOverride(resolved.target);
        if (action.property === "visible") {
          override.visible = action.value === true;
        } else {
          override.properties = {
            ...(override.properties ?? {}),
            [action.property]: action.value,
          };
        }
        return { ok: true };
      }
      case "node.setData": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "node",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        const override = this.ensureOverride(resolved.target);
        const merged: Record<string, CanvasJsonValue> = {
          ...cloneJsonRecord(override.dataPatch),
          ...cloneJsonRecord(action.patch),
        };
        const validated = validateCanvasActorJsonValue(merged, {
          path: "override.dataPatch",
          maxBytes: CANVAS_ACTOR_LIMITS.maxDataPatchBytes,
          requireObject: true,
        });
        if (
          !validated.valid ||
          validated.value === null ||
          typeof validated.value !== "object" ||
          Array.isArray(validated.value)
        ) {
          return {
            ok: false,
            error: errorResult(
              validated.errors.some((message) => message.includes("exceeds"))
                ? "ACTOR_LIMIT_EXCEEDED"
                : "ACTOR_INVALID_ACTION",
              validated.errors[0] ?? "Invalid node data patch.",
            ),
          };
        }
        override.dataPatch = validated.value as Record<string, CanvasJsonValue>;
        return { ok: true };
      }
      case "node.clearOverride": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "node",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        this.overrides.delete(resolved.target);
        return { ok: true };
      }
      case "group.expand":
      case "group.collapse":
      case "group.toggle": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "group",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        const override = this.ensureOverride(resolved.target);
        if (action.type === "group.expand") {
          override.collapsed = false;
        } else if (action.type === "group.collapse") {
          override.collapsed = true;
        } else {
          override.collapsed = !this.effectiveGroupCollapsed(resolved.target);
        }
        return { ok: true };
      }
      case "timeline.play":
      case "timeline.pause":
      case "timeline.toggle":
      case "timeline.seek":
      case "timeline.gotoFrame": {
        const actionName =
          action.type === "timeline.play"
            ? "play"
            : action.type === "timeline.pause"
              ? "pause"
              : action.type === "timeline.toggle"
                ? "toggle"
                : action.type === "timeline.seek"
                  ? "seek"
                  : "gotoFrame";
        const effect: CanvasActorTimelineEffect = {
          kind: "timeline",
          action: actionName,
          tick: context.tick,
          timeMs: context.timeMs,
          ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
          ...(action.type === "timeline.seek"
            ? { seekTimeMs: action.timeMs }
            : {}),
          ...(action.type === "timeline.gotoFrame"
            ? { frame: action.frame }
            : {}),
        };
        const effectError = this.pushPendingEffect(effect);
        return effectError === undefined
          ? { ok: true, effect }
          : { ok: false, error: effectError };
      }
      case "world.set": {
        const next: Record<string, CanvasJsonValue> = {
          ...this.worldVariables,
          [action.name]: clonePlainValue(action.value),
        };
        if (!this.applyWorldVariables(next)) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_LIMIT_EXCEEDED",
              `World variables exceed ${CANVAS_ACTOR_LIMITS.maxWorldBytes} bytes.`,
            ),
          };
        }
        return { ok: true };
      }
      case "world.toggle": {
        const current = hasOwn(this.worldVariables, action.name)
          ? this.worldVariables[action.name]
          : undefined;
        let nextValue: boolean;
        if (current === undefined) {
          nextValue = true;
        } else if (typeof current === "boolean") {
          nextValue = !current;
        } else {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_INVALID_ACTION",
              `World variable "${action.name}" is not a boolean.`,
            ),
          };
        }
        const next: Record<string, CanvasJsonValue> = {
          ...this.worldVariables,
          [action.name]: nextValue,
        };
        if (!this.applyWorldVariables(next)) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_LIMIT_EXCEEDED",
              `World variables exceed ${CANVAS_ACTOR_LIMITS.maxWorldBytes} bytes.`,
            ),
          };
        }
        return { ok: true };
      }
      case "world.increment": {
        const raw = hasOwn(this.worldVariables, action.name)
          ? this.worldVariables[action.name]
          : 0;
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_INVALID_ACTION",
              `World variable "${action.name}" is not a number.`,
            ),
          };
        }
        const nextNumber = raw + action.delta;
        if (
          !Number.isFinite(nextNumber) ||
          Math.abs(nextNumber) > CANVAS_ACTOR_LIMITS.maxWorldNumberMagnitude
        ) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_LIMIT_EXCEEDED",
              `World variable "${action.name}" exceeds numeric bounds.`,
            ),
          };
        }
        const next: Record<string, CanvasJsonValue> = {
          ...this.worldVariables,
          [action.name]: nextNumber === 0 ? 0 : nextNumber,
        };
        if (!this.applyWorldVariables(next)) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_LIMIT_EXCEEDED",
              `World variables exceed ${CANVAS_ACTOR_LIMITS.maxWorldBytes} bytes.`,
            ),
          };
        }
        return { ok: true };
      }
      case "event.emit": {
        if (this.pendingEvents.length >= this.maxEventsPerTick) {
          return {
            ok: false,
            error: errorResult(
              "ACTOR_LIMIT_EXCEEDED",
              `Actor world exceeded maxEventsPerTick (${this.maxEventsPerTick}).`,
            ),
          };
        }
        this.pendingEvents.push({
          name: action.name,
          ...(action.payload !== undefined
            ? { payload: clonePlainValue(action.payload) }
            : {}),
          ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
        });
        return { ok: true };
      }
      case "generator.rerun": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "generator",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        const effect: CanvasActorGeneratorRerunEffect = {
          kind: "generator.rerun",
          target: resolved.target,
          tick: context.tick,
          timeMs: context.timeMs,
          ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
        };
        const effectError = this.pushPendingEffect(effect);
        return effectError === undefined
          ? { ok: true, effect }
          : { ok: false, error: effectError };
      }
      case "camera.focus": {
        const resolved = this.resolveTarget(
          action.target,
          sourceNodeId,
          "node",
        );
        if (resolved.target === undefined) {
          return { ok: false, error: resolved.error };
        }
        const effect: CanvasActorCameraEffect = {
          kind: "camera",
          target: resolved.target,
          tick: context.tick,
          timeMs: context.timeMs,
          ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
          ...(action.zoom !== undefined ? { zoom: action.zoom } : {}),
          ...(action.durationMs !== undefined
            ? { durationMs: action.durationMs }
            : {}),
        };
        const effectError = this.pushPendingEffect(effect);
        return effectError === undefined
          ? { ok: true, effect }
          : { ok: false, error: effectError };
      }
      case "sequence":
        return {
          ok: false,
          error: errorResult(
            "ACTOR_INVALID_ACTION",
            "Nested sequence actions must be expanded before execution.",
          ),
        };
      default: {
        const exhaustive: never = action;
        return {
          ok: false,
          error: errorResult(
            "ACTOR_INVALID_ACTION",
            `Unsupported actor action ${String(exhaustive)}.`,
          ),
        };
      }
    }
  }

  private applyActorOverridesToFrame(
    baseDocument: CanvasDocument,
    tickTime: number,
  ): CanvasDocument {
    const nodes = baseDocument.nodes.map((node) => {
      const override = this.overrides.get(node.id);
      const actor = this.actorById.get(node.id);
      const lifecycleHidden =
        actor !== undefined && !isActorConfigActive(actor.config, tickTime);
      if (override === undefined && !lifecycleHidden) {
        return node;
      }
      return this.applyOverrideToNode(node, override, lifecycleHidden);
    });
    return { ...baseDocument, nodes };
  }

  private applyOverrideToNode(
    node: CanvasNode,
    override: InternalNodeOverride | undefined,
    lifecycleHidden: boolean,
  ): CanvasNode {
    const next: Record<string, unknown> = {
      ...node,
      position: { x: node.position.x, y: node.position.y },
      size: { width: node.size.width, height: node.size.height },
      data: clonePlainValue(node.data) as Record<string, unknown>,
      ...(node.style !== undefined ? { style: { ...node.style } } : {}),
      ...(node.extensions !== undefined
        ? { extensions: { ...node.extensions } }
        : {}),
    };
    const properties = override?.properties;
    if (properties !== undefined) {
      for (const [property, value] of Object.entries(properties)) {
        if (value === undefined) {
          continue;
        }
        switch (property) {
          case "position.x":
          case "position.y": {
            const position = next.position as { x: number; y: number };
            if (typeof value === "number") {
              next.position =
                property === "position.x"
                  ? { x: value, y: position.y }
                  : { x: position.x, y: value };
            }
            break;
          }
          case "width":
          case "height": {
            const size = next.size as { width: number; height: number };
            if (typeof value === "number") {
              next.size =
                property === "width"
                  ? { width: value, height: size.height }
                  : { width: size.width, height: value };
            }
            break;
          }
          case "opacity":
          case "fontSize":
            if (typeof value === "number") {
              next.style = {
                ...((next.style as Record<string, unknown> | undefined) ?? {}),
                [property]: value,
              };
            }
            break;
          case "fill":
          case "stroke":
          case "textColor":
            if (typeof value === "string") {
              next.style = {
                ...((next.style as Record<string, unknown> | undefined) ?? {}),
                [property]: value,
              };
            }
            break;
          default:
            break;
        }
      }
    }
    const extensions: Record<string, unknown> = isPlainRecord(next.extensions)
      ? (next.extensions as Record<string, unknown>)
      : {};
    const rawFrame = extensions[CANVAS_MOTION_FRAME_EXTENSION_KEY];
    const frameExt: Record<string, unknown> = isPlainRecord(rawFrame)
      ? { ...rawFrame }
      : {};
    if (properties !== undefined) {
      const rotation = properties.rotation;
      if (typeof rotation === "number") {
        frameExt.rotation = rotation;
      }
      const scale = properties.scale;
      if (typeof scale === "number") {
        frameExt.scale = scale;
      }
    }
    if (override?.visible !== undefined) {
      if (override.visible) {
        delete frameExt.hidden;
      } else {
        frameExt.hidden = true;
      }
    }
    if (lifecycleHidden) {
      frameExt.hidden = true;
    }
    if (override?.dataPatch !== undefined) {
      next.data = {
        ...(next.data as Record<string, unknown>),
        ...cloneJsonRecord(override.dataPatch),
      };
    }
    if (override?.collapsed !== undefined) {
      next.data = {
        ...(next.data as Record<string, unknown>),
        collapsed: override.collapsed,
      };
    }
    if (Object.keys(frameExt).length > 0) {
      extensions[CANVAS_MOTION_FRAME_EXTENSION_KEY] = frameExt;
    } else {
      delete extensions[CANVAS_MOTION_FRAME_EXTENSION_KEY];
    }
    if (Object.keys(extensions).length > 0) {
      next.extensions = extensions as CanvasExtensionBag;
    } else {
      delete next.extensions;
    }
    return next as CanvasNode;
  }

  private captureDispatchSnapshot(): {
    readonly world: Record<string, CanvasJsonValue>;
    readonly overrides: Map<string, InternalNodeOverride>;
    readonly pendingEvents: CanvasBehaviorEvent[];
    readonly pendingEffectsLength: number;
    readonly tickActionsProcessed: number;
    readonly diagnosticsLength: number;
  } {
    const overrides = new Map<string, InternalNodeOverride>();
    for (const [nodeId, override] of this.overrides) {
      overrides.set(nodeId, clonePlainValue(override));
    }
    return {
      world: cloneJsonRecord(this.worldVariables),
      overrides,
      pendingEvents: this.pendingEvents.map(cloneEvent),
      pendingEffectsLength: this.pendingEffects.length,
      tickActionsProcessed: this.tickActionsProcessed,
      diagnosticsLength: this.diagnostics.length,
    };
  }

  private restoreDispatchSnapshot(snapshot: {
    readonly world: Record<string, CanvasJsonValue>;
    readonly overrides: Map<string, InternalNodeOverride>;
    readonly pendingEvents: CanvasBehaviorEvent[];
    readonly pendingEffectsLength: number;
    readonly tickActionsProcessed: number;
    readonly diagnosticsLength: number;
  }): void {
    this.worldVariables = snapshot.world;
    this.overrides = snapshot.overrides;
    this.pendingEvents = snapshot.pendingEvents;
    this.pendingEffects.length = snapshot.pendingEffectsLength;
    this.tickActionsProcessed = snapshot.tickActionsProcessed;
    this.diagnostics.length = snapshot.diagnosticsLength;
  }

  private currentPluginOutputs(): Readonly<Record<string, unknown>> {
    if (this.pluginOutputsResolver !== undefined) {
      const resolved = this.pluginOutputsResolver();
      if (resolved !== undefined) {
        return resolved;
      }
    }
    return this.pluginOutputs;
  }

  private notify(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.getStateSnapshot();
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }
}

/**
 * Creates a deterministic {@link CanvasActorWorld} bound to a validated
 * document.
 *
 * @param document Valid `.kvcanvas` document.
 * @param options Optional initial time and plugin output maps.
 * @returns Actor world instance.
 */
export function createCanvasActorWorld(
  document: CanvasDocument,
  options: CanvasActorWorldOptions = {},
): CanvasActorWorld {
  return new CanvasActorWorld(document, options);
}

/**
 * Checks whether a validated document contains any actor/world configuration
 * that requires deterministic actor-world simulation instead of stateless
 * motion evaluation.
 *
 * @param document Canvas document.
 * @returns `true` when a world or node actor extension is present.
 */
export function hasCanvasActorConfiguration(document: CanvasDocument): boolean {
  if (
    document.extensions !== undefined &&
    Object.prototype.hasOwnProperty.call(
      document.extensions,
      CANVAS_ACTOR_WORLD_EXTENSION_KEY,
    )
  ) {
    return true;
  }
  return document.nodes.some(
    (node) =>
      node.type === "control" ||
      (node.extensions !== undefined &&
        Object.prototype.hasOwnProperty.call(
          node.extensions,
          CANVAS_ACTOR_EXTENSION_KEY,
        )),
  );
}

/** Deterministic frame evaluator used by exports and host simulations. */
export interface CanvasFrameEvaluator {
  /** Evaluates one deterministic derived frame at the requested time. */
  evaluate(timeMs: number): CanvasMotionFrame;
  /** Releases retained actor world resources. */
  dispose(): void;
}

/**
 * Creates a frame evaluator that replays a deterministic {@link CanvasActorWorld}
 * from tick 0 for documents with actor configuration, or falls back to
 * stateless {@link evaluateCanvasMotion} evaluation otherwise.
 *
 * @param document Valid Canvas document.
 * @param options Optional plugin output/behavior providers.
 * @returns Frame evaluator with `dispose`.
 */
export function createCanvasFrameEvaluator(
  document: CanvasDocument,
  options: CanvasActorWorldOptions = {},
): CanvasFrameEvaluator {
  const canonical = assertValidCanvasDocument(document);
  if (!hasCanvasActorConfiguration(canonical)) {
    return {
      evaluate: (timeMs: number) =>
        evaluateCanvasMotion(canonical, timeMs, {
          pluginOutputs: options.pluginOutputs,
        }),
      dispose: () => undefined,
    };
  }
  const world = new CanvasActorWorld(canonical, options);
  return {
    evaluate: (timeMs: number): CanvasMotionFrame => {
      try {
        world.advanceTo(timeMs);
        const frame = world.evaluateFrame();
        world.drainEffects();
        const diagnostics = frame.actorDiagnostics;
        if (diagnostics.length === 0) {
          return frame;
        }
        return {
          ...frame,
          warnings: [
            ...frame.warnings,
            ...diagnostics.map(
              (item) =>
                `Actor${item.nodeId !== undefined ? ` "${item.nodeId}"` : ""} ${item.code}: ${item.message}`,
            ),
          ],
        };
      } catch (error: unknown) {
        const fallback = evaluateCanvasMotion(canonical, timeMs, {
          pluginOutputs: options.pluginOutputs,
        });
        return {
          ...fallback,
          warnings: [
            ...fallback.warnings,
            `Actor simulation failed: ${error instanceof Error ? error.message : "unknown error"}`,
          ],
        };
      }
    },
    dispose: () => {
      world.dispose();
    },
  };
}
