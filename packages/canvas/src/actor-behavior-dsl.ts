/**
 * Bounded, browser-safe actor behavior DSL (`kveria-behavior-dsl` v1).
 *
 * Reuses the shared safe-script engine with read-only `self`/`world`/`events`
 * snapshots, a mutable bounded `state` object, deterministic time/frame/seed
 * builtins and declarative `emit.action` / `emit.event` outputs. No `eval`,
 * `new Function`, host globals or wall-clock/random access.
 */
import {
  CANVAS_ACTOR_LIMITS,
  CANVAS_BEHAVIOR_DSL_LANGUAGE,
  CANVAS_BEHAVIOR_DSL_VERSION,
  CANVAS_LIMITS,
  CANVAS_MOTION_LIMITS,
} from "./limits.ts";
import type { CanvasActorAction, CanvasJsonValue } from "./types.ts";
import {
  isValidCanvasId,
  validateCanvasActorAction,
  validateCanvasActorJsonValue,
  type CanvasActorActionValidationOptions,
} from "./validation.ts";
import {
  BUILTIN_NAMES,
  ScriptInterpreter,
  ScriptRuntimeError,
  ScriptSyntaxError,
  clampScriptLimit,
  parseScriptProgramInternal,
  type ScriptDiagnostic,
  type ScriptProgramOptions,
  type ScriptSourceLocation,
  type ScriptStatement,
  type ScriptValue,
} from "./script-engine.ts";

/** Structured actor behavior diagnostic. */
export interface CanvasBehaviorDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  readonly column: number;
}

/** Parse result for a behavior DSL program. */
export interface CanvasBehaviorParseResult {
  readonly ok: boolean;
  readonly diagnostics: readonly CanvasBehaviorDiagnostic[];
}

/** Resource usage counters reported by behavior execution. */
export interface CanvasBehaviorUsage {
  readonly steps: number;
  readonly operations: number;
  readonly iterations: number;
}

/** Read-only self snapshot exposed to actor behavior programs. */
export interface CanvasBehaviorSelfSnapshot {
  readonly id: string;
  readonly type: string;
  readonly typeVersion: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: Readonly<Record<string, CanvasJsonValue>>;
  readonly state: Readonly<Record<string, CanvasJsonValue>>;
  readonly tags: readonly string[];
}

/** Event record delivered to actors on the next simulation tick. */
export interface CanvasBehaviorEvent {
  readonly name: string;
  readonly payload?: CanvasJsonValue;
  readonly sourceNodeId?: string;
}

/** Deterministic per-tick context passed to behavior programs. */
export interface CanvasBehaviorContext {
  readonly sourceNodeId?: string;
  readonly self: CanvasBehaviorSelfSnapshot;
  readonly state: Readonly<Record<string, CanvasJsonValue>>;
  readonly world: Readonly<Record<string, CanvasJsonValue>>;
  readonly events: readonly CanvasBehaviorEvent[];
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly dtMs: number;
  readonly seed: number;
}

/** Options accepted by {@link executeCanvasBehaviorProgram}. */
export interface CanvasBehaviorExecutionOptions {
  readonly maxSteps?: number;
  readonly maxLoopIterations?: number;
  readonly maxDepth?: number;
  readonly maxActions?: number;
  readonly maxEvents?: number;
  readonly actionValidationOptions?: CanvasActorActionValidationOptions;
}

/** Deterministic behavior execution/normalization result. */
export interface CanvasBehaviorResult {
  readonly ok: boolean;
  readonly state: Record<string, CanvasJsonValue>;
  readonly actions: readonly CanvasActorAction[];
  readonly events: readonly CanvasBehaviorEvent[];
  readonly usage: CanvasBehaviorUsage;
  readonly diagnostics: readonly CanvasBehaviorDiagnostic[];
}

/** Options accepted by {@link normalizeCanvasBehaviorResult}. */
export interface CanvasBehaviorNormalizeOptions {
  readonly sourceNodeId?: string;
  readonly previousState?: Readonly<Record<string, CanvasJsonValue>>;
  readonly maxActions?: number;
  readonly maxEvents?: number;
  readonly actionValidationOptions?: CanvasActorActionValidationOptions;
}

const BEHAVIOR_PREDECLARED_NAMES: ReadonlySet<string> = new Set([
  "timeMs",
  "timeSec",
  "frame",
  "fps",
  "durationMs",
  "dtMs",
  "seed",
  "PI",
  "TAU",
  "self",
  "state",
  "world",
  "events",
]);

const BEHAVIOR_RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...BEHAVIOR_PREDECLARED_NAMES,
  ...BUILTIN_NAMES,
  "emit",
]);

const BEHAVIOR_PROGRAM_OPTIONS: ScriptProgramOptions = {
  maxProgramChars: CANVAS_ACTOR_LIMITS.maxBehaviorProgramChars,
  programLabel: "Behavior program",
  maxDepth: CANVAS_ACTOR_LIMITS.maxDepth,
  reservedNames: BEHAVIOR_RESERVED_NAMES,
};

const SAFE_EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const SAFE_ACTOR_TOKEN_RE = /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/;
const DISALLOWED_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function zeroUsage(): CanvasBehaviorUsage {
  return { steps: 0, operations: 0, iterations: 0 };
}

function behaviorDiagnostic(
  code: string,
  message: string,
  line = 0,
  column = 0,
): CanvasBehaviorDiagnostic {
  return { code, message, line, column };
}

function mapScriptDiagnostic(
  diagnostic: ScriptDiagnostic,
  phase: "syntax" | "runtime",
): CanvasBehaviorDiagnostic {
  let code = diagnostic.code;
  if (code.startsWith("ACTOR_")) {
    // Preserve structured actor emit/limit codes.
  } else if (code === "LIMIT_EXCEEDED") {
    code = "ACTOR_LIMIT_EXCEEDED";
  } else {
    code = phase === "syntax" ? "ACTOR_SYNTAX_ERROR" : "ACTOR_RUNTIME_ERROR";
  }
  return {
    code,
    message: diagnostic.message,
    line: diagnostic.line,
    column: diagnostic.column,
  };
}

function clonePreviousState(value: unknown): Record<string, CanvasJsonValue> {
  if (!isPlainRecord(value)) {
    return {};
  }
  const validated = validateCanvasActorJsonValue(value, {
    path: "state",
    maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
    requireObject: true,
  });
  if (
    !validated.valid ||
    validated.value === null ||
    typeof validated.value !== "object" ||
    Array.isArray(validated.value)
  ) {
    return {};
  }
  return validated.value as Record<string, CanvasJsonValue>;
}

function toScriptValue(value: CanvasJsonValue): ScriptValue {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const items = value as readonly CanvasJsonValue[];
    return items.map((item) => toScriptValue(item));
  }
  const out: Record<string, ScriptValue> = Object.create(null) as Record<
    string,
    ScriptValue
  >;
  for (const [key, child] of Object.entries(value)) {
    out[key] = toScriptValue(child);
  }
  return out;
}

function markReadOnlyValues(value: unknown, set: WeakSet<object>): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (set.has(value)) {
    return;
  }
  set.add(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      markReadOnlyValues(item, set);
    }
    return;
  }
  for (const child of Object.values(value as Record<string, unknown>)) {
    markReadOnlyValues(child, set);
  }
}

interface NormalizedBehaviorContext {
  readonly sourceNodeId: string;
  readonly self: CanvasBehaviorSelfSnapshot;
  readonly state: Record<string, CanvasJsonValue>;
  readonly world: Record<string, CanvasJsonValue>;
  readonly events: readonly CanvasBehaviorEvent[];
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly dtMs: number;
  readonly seed: number;
}

function validateBehaviorContext(rawContext: unknown):
  | { readonly ok: true; readonly context: NormalizedBehaviorContext }
  | {
      readonly ok: false;
      readonly diagnostics: readonly CanvasBehaviorDiagnostic[];
    } {
  const errors: string[] = [];
  if (!isPlainRecord(rawContext)) {
    return {
      ok: false,
      diagnostics: [
        behaviorDiagnostic(
          "ACTOR_INVALID_CONTEXT",
          "Behavior context must be a plain object.",
        ),
      ],
    };
  }
  const selfRaw = rawContext.self;
  if (!isPlainRecord(selfRaw)) {
    errors.push("self must be an object snapshot.");
  }
  const numericFields = [
    "timeMs",
    "frame",
    "fps",
    "durationMs",
    "dtMs",
    "seed",
  ] as const;
  for (const field of numericFields) {
    const value = rawContext[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${field} must be a finite number.`);
    }
  }
  const timeMs = rawContext.timeMs;
  if (
    typeof timeMs === "number" &&
    (timeMs < 0 || timeMs > CANVAS_ACTOR_LIMITS.maxTimelineSeekMs)
  ) {
    errors.push("timeMs is out of bounds.");
  }
  const dtMs = rawContext.dtMs;
  if (typeof dtMs === "number" && (dtMs < 0 || dtMs > 60_000)) {
    errors.push("dtMs is out of bounds.");
  }
  const frame = rawContext.frame;
  if (
    typeof frame === "number" &&
    (!Number.isInteger(frame) ||
      frame < 0 ||
      frame > CANVAS_ACTOR_LIMITS.maxFrameIndex)
  ) {
    errors.push("frame must be a bounded non-negative integer.");
  }
  const fps = rawContext.fps;
  if (
    typeof fps === "number" &&
    (!Number.isInteger(fps) ||
      fps < CANVAS_MOTION_LIMITS.minFps ||
      fps > CANVAS_MOTION_LIMITS.maxFps)
  ) {
    errors.push("fps must be a bounded frame rate.");
  }
  const durationMs = rawContext.durationMs;
  if (
    typeof durationMs === "number" &&
    (durationMs < 0 || durationMs > CANVAS_ACTOR_LIMITS.maxTimelineSeekMs)
  ) {
    errors.push("durationMs is out of bounds.");
  }
  const seed = rawContext.seed;
  if (
    typeof seed === "number" &&
    (!Number.isInteger(seed) || seed < 0 || seed > Number.MAX_SAFE_INTEGER)
  ) {
    errors.push("seed must be a bounded non-negative integer.");
  }

  let self: CanvasBehaviorSelfSnapshot | null = null;
  if (isPlainRecord(selfRaw)) {
    if (typeof selfRaw.id !== "string" || !isValidCanvasId(selfRaw.id)) {
      errors.push("self.id must be a valid Canvas id.");
    }
    if (
      typeof selfRaw.type !== "string" ||
      selfRaw.type.length === 0 ||
      selfRaw.type.length > 64
    ) {
      errors.push("self.type must be a bounded non-empty string.");
    }
    if (
      typeof selfRaw.typeVersion !== "number" ||
      !Number.isInteger(selfRaw.typeVersion) ||
      selfRaw.typeVersion < 1 ||
      selfRaw.typeVersion > 100000
    ) {
      errors.push("self.typeVersion must be a positive integer.");
    }
    for (const field of ["x", "y"] as const) {
      const value = selfRaw[field];
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        Math.abs(value) > CANVAS_LIMITS.maxCoordinate
      ) {
        errors.push(`self.${field} must be a finite coordinate.`);
      }
    }
    for (const field of ["width", "height"] as const) {
      const value = selfRaw[field];
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value <= 0 ||
        value > CANVAS_LIMITS.maxNodeSize
      ) {
        errors.push(`self.${field} must be a bounded positive dimension.`);
      }
    }
    const dataResult = validateCanvasActorJsonValue(selfRaw.data, {
      path: "self.data",
      maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
      requireObject: true,
    });
    errors.push(...dataResult.errors);
    const selfStateResult = validateCanvasActorJsonValue(selfRaw.state, {
      path: "self.state",
      maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
      requireObject: true,
    });
    errors.push(...selfStateResult.errors);
    const tags: string[] = [];
    if (!Array.isArray(selfRaw.tags)) {
      errors.push("self.tags must be an array of safe tokens.");
    } else {
      if (selfRaw.tags.length > CANVAS_ACTOR_LIMITS.maxTagsPerNode) {
        errors.push(
          `self.tags must not exceed ${CANVAS_ACTOR_LIMITS.maxTagsPerNode} entries.`,
        );
      }
      for (const tag of selfRaw.tags) {
        if (typeof tag !== "string" || !SAFE_ACTOR_TOKEN_RE.test(tag)) {
          errors.push("self.tags contains an invalid token.");
          continue;
        }
        tags.push(tag);
      }
    }
    if (errors.length === 0) {
      self = {
        id: selfRaw.id as string,
        type: selfRaw.type as string,
        typeVersion: selfRaw.typeVersion as number,
        x: selfRaw.x as number,
        y: selfRaw.y as number,
        width: selfRaw.width as number,
        height: selfRaw.height as number,
        data: dataResult.value as Record<string, CanvasJsonValue>,
        state: selfStateResult.value as Record<string, CanvasJsonValue>,
        tags,
      };
    }
  }

  const stateResult = validateCanvasActorJsonValue(rawContext.state, {
    path: "state",
    maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
    requireObject: true,
  });
  errors.push(...stateResult.errors);
  const worldResult = validateCanvasActorJsonValue(rawContext.world, {
    path: "world",
    maxBytes: CANVAS_ACTOR_LIMITS.maxWorldBytes,
    requireObject: true,
  });
  errors.push(...worldResult.errors);

  let events: CanvasBehaviorEvent[] | null = null;
  const eventsRaw = rawContext.events;
  if (!Array.isArray(eventsRaw)) {
    errors.push("events must be an array.");
  } else if (eventsRaw.length > CANVAS_ACTOR_LIMITS.maxEventsPerTick) {
    errors.push(
      `events must not exceed ${CANVAS_ACTOR_LIMITS.maxEventsPerTick} entries.`,
    );
  } else {
    const parsedEvents: CanvasBehaviorEvent[] = [];
    const eventItems = eventsRaw as readonly unknown[];
    for (let index = 0; index < eventItems.length; index += 1) {
      const item = eventItems[index];
      if (!isPlainRecord(item)) {
        errors.push(`events[${index}] must be an object.`);
        continue;
      }
      for (const key of Object.keys(item)) {
        if (key !== "name" && key !== "payload" && key !== "sourceNodeId") {
          errors.push(`events[${index}] contains unsupported field "${key}".`);
        }
      }
      if (
        typeof item.name !== "string" ||
        !SAFE_EVENT_NAME_RE.test(item.name)
      ) {
        errors.push(`events[${index}].name must be a safe event token.`);
        continue;
      }
      let payload: CanvasJsonValue | undefined;
      if (item.payload !== undefined) {
        const payloadResult = validateCanvasActorJsonValue(item.payload, {
          path: `events[${index}].payload`,
          maxBytes: CANVAS_ACTOR_LIMITS.maxEventPayloadBytes,
        });
        if (!payloadResult.valid) {
          errors.push(...payloadResult.errors);
          continue;
        }
        payload = payloadResult.value as CanvasJsonValue;
      }
      let sourceNodeId: string | undefined;
      if (item.sourceNodeId !== undefined) {
        if (
          typeof item.sourceNodeId !== "string" ||
          !isValidCanvasId(item.sourceNodeId)
        ) {
          errors.push(`events[${index}].sourceNodeId must be a valid id.`);
          continue;
        }
        sourceNodeId = item.sourceNodeId;
      }
      parsedEvents.push({
        name: item.name,
        ...(item.payload !== undefined ? { payload } : {}),
        ...(sourceNodeId !== undefined ? { sourceNodeId } : {}),
      });
    }
    events = parsedEvents;
  }

  let sourceNodeId: string | undefined;
  if (rawContext.sourceNodeId !== undefined) {
    if (
      typeof rawContext.sourceNodeId !== "string" ||
      !isValidCanvasId(rawContext.sourceNodeId)
    ) {
      errors.push("sourceNodeId must be a valid Canvas id.");
    } else {
      sourceNodeId = rawContext.sourceNodeId;
    }
  }

  if (
    errors.length > 0 ||
    self === null ||
    events === null ||
    !stateResult.valid ||
    !worldResult.valid ||
    typeof rawContext.timeMs !== "number" ||
    typeof rawContext.frame !== "number" ||
    typeof rawContext.fps !== "number" ||
    typeof rawContext.durationMs !== "number" ||
    typeof rawContext.dtMs !== "number" ||
    typeof rawContext.seed !== "number"
  ) {
    return {
      ok: false,
      diagnostics: errors.map((message) =>
        behaviorDiagnostic("ACTOR_INVALID_CONTEXT", message, 1, 1),
      ),
    };
  }
  return {
    ok: true,
    context: {
      sourceNodeId: sourceNodeId ?? self.id,
      self,
      state: stateResult.value as Record<string, CanvasJsonValue>,
      world: worldResult.value as Record<string, CanvasJsonValue>,
      events,
      timeMs: rawContext.timeMs,
      frame: rawContext.frame,
      fps: rawContext.fps,
      durationMs: rawContext.durationMs,
      dtMs: rawContext.dtMs,
      seed: rawContext.seed,
    },
  };
}

class BehaviorInterpreter extends ScriptInterpreter {
  private readonly mutableState: Record<string, ScriptValue>;
  private readonly maxActions: number;
  private readonly maxEvents: number;
  private readonly actionValidationOptions:
    CanvasActorActionValidationOptions | undefined;
  private readonly actions: CanvasActorAction[] = [];
  private readonly events: CanvasBehaviorEvent[] = [];

  constructor(
    statements: readonly ScriptStatement[],
    context: NormalizedBehaviorContext,
    options: CanvasBehaviorExecutionOptions,
    readOnlyObjects: WeakSet<object>,
  ) {
    const stateValue = toScriptValue(context.state);
    const mutableState =
      stateValue !== null &&
      typeof stateValue === "object" &&
      !Array.isArray(stateValue)
        ? (stateValue as Record<string, ScriptValue>)
        : (Object.create(null) as Record<string, ScriptValue>);
    const selfValue = toScriptValue({
      id: context.self.id,
      type: context.self.type,
      typeVersion: context.self.typeVersion,
      x: context.self.x,
      y: context.self.y,
      width: context.self.width,
      height: context.self.height,
      data: context.self.data,
      state: context.self.state,
      tags: [...context.self.tags],
    });
    const worldValue = toScriptValue(context.world);
    const eventsValue = toScriptValue(
      context.events as unknown as CanvasJsonValue,
    );
    markReadOnlyValues(selfValue, readOnlyObjects);
    markReadOnlyValues(worldValue, readOnlyObjects);
    markReadOnlyValues(eventsValue, readOnlyObjects);
    super(statements, {
      seed: context.seed,
      predeclared: [
        { name: "timeMs", value: context.timeMs },
        { name: "timeSec", value: context.timeMs / 1000 },
        { name: "frame", value: context.frame },
        { name: "fps", value: context.fps },
        { name: "durationMs", value: context.durationMs },
        { name: "dtMs", value: context.dtMs },
        { name: "seed", value: context.seed },
        { name: "PI", value: Math.PI },
        { name: "TAU", value: Math.PI * 2 },
        { name: "self", value: selfValue },
        { name: "state", value: mutableState },
        { name: "world", value: worldValue },
        { name: "events", value: eventsValue },
      ],
      reservedNames: BEHAVIOR_RESERVED_NAMES,
      maxSteps: clampScriptLimit(
        options.maxSteps,
        CANVAS_ACTOR_LIMITS.maxSteps,
      ),
      maxLoopIterations: clampScriptLimit(
        options.maxLoopIterations,
        CANVAS_ACTOR_LIMITS.maxLoopIterations,
      ),
      maxDepth: clampScriptLimit(
        options.maxDepth,
        CANVAS_ACTOR_LIMITS.maxDepth,
      ),
      emitIdentifierMessage:
        "emit is only accessible through emit.action/event calls.",
      readOnlyObjects,
    });
    this.mutableState = mutableState;
    this.maxActions = clampScriptLimit(
      options.maxActions ?? CANVAS_ACTOR_LIMITS.maxActionsPerExecution,
      CANVAS_ACTOR_LIMITS.maxActionsPerExecution,
    );
    this.maxEvents = clampScriptLimit(
      options.maxEvents ?? CANVAS_ACTOR_LIMITS.maxEventsPerExecution,
      CANVAS_ACTOR_LIMITS.maxEventsPerExecution,
    );
    this.actionValidationOptions = options.actionValidationOptions;
  }

  getStateObject(): Record<string, ScriptValue> {
    return this.mutableState;
  }

  getActions(): readonly CanvasActorAction[] {
    return this.actions;
  }

  getEvents(): readonly CanvasBehaviorEvent[] {
    return this.events;
  }

  private toPlainJson(
    value: ScriptValue,
    field: string,
    loc: ScriptSourceLocation,
    depth = 0,
  ): unknown {
    if (depth > CANVAS_LIMITS.maxJsonDepth) {
      throw this.runtimeError(
        "ACTOR_LIMIT_EXCEEDED",
        `${field} exceeds maximum nesting depth.`,
        loc,
      );
    }
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "string"
    ) {
      return value;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw this.runtimeError(
          "ACTOR_INVALID_ACTION",
          `${field} contains a non-finite number.`,
          loc,
        );
      }
      return value;
    }
    if (Array.isArray(value)) {
      if (value.length > CANVAS_LIMITS.maxJsonEntries) {
        throw this.runtimeError(
          "ACTOR_LIMIT_EXCEEDED",
          `${field} exceeds ${CANVAS_LIMITS.maxJsonEntries} entries.`,
          loc,
        );
      }
      return value.map((item) => this.toPlainJson(item, field, loc, depth + 1));
    }
    const keys = Object.keys(value);
    if (keys.length > CANVAS_LIMITS.maxJsonEntries) {
      throw this.runtimeError(
        "ACTOR_LIMIT_EXCEEDED",
        `${field} exceeds ${CANVAS_LIMITS.maxJsonEntries} entries.`,
        loc,
      );
    }
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw this.runtimeError(
          "ACTOR_INVALID_ACTION",
          `${field} contains forbidden key "${key}".`,
          loc,
        );
      }
      if (DISALLOWED_CONTROL_RE.test(key)) {
        throw this.runtimeError(
          "ACTOR_INVALID_ACTION",
          `${field} contains a control character in a key.`,
          loc,
        );
      }
      out[key] = this.toPlainJson(value[key] ?? null, field, loc, depth + 1);
    }
    return out;
  }

  protected override onEmit(
    method: string,
    args: readonly ScriptValue[],
    loc: ScriptSourceLocation,
  ): ScriptValue {
    if (method === "action") {
      if (args.length !== 1) {
        throw this.runtimeError(
          "ACTOR_INVALID_ACTION",
          "emit.action expects exactly one object argument.",
          loc,
        );
      }
      const plain = this.toPlainJson(args[0] ?? null, "emit.action", loc);
      const validated = validateCanvasActorAction(plain, {
        ...(this.actionValidationOptions ?? {}),
        path: "emit.action",
      });
      if (!validated.valid || validated.action === null) {
        throw this.runtimeError(
          "ACTOR_INVALID_ACTION",
          `Invalid actor action emitted: ${validated.errors[0] ?? "invalid action"}`,
          loc,
        );
      }
      if (this.actions.length >= this.maxActions) {
        throw this.runtimeError(
          "ACTOR_LIMIT_EXCEEDED",
          `Behavior exceeds ${this.maxActions} emitted actions.`,
          loc,
        );
      }
      this.actions.push(validated.action);
      return null;
    }
    if (method === "event") {
      if (args.length < 1 || args.length > 2) {
        throw this.runtimeError(
          "ACTOR_INVALID_EVENT",
          "emit.event expects a name and optional payload.",
          loc,
        );
      }
      const name = args[0];
      if (typeof name !== "string" || !SAFE_EVENT_NAME_RE.test(name)) {
        throw this.runtimeError(
          "ACTOR_INVALID_EVENT",
          "emit.event name must be a safe event token.",
          loc,
        );
      }
      let payload: CanvasJsonValue | undefined;
      if (args.length === 2) {
        const plain = this.toPlainJson(args[1] ?? null, "emit.event", loc);
        const validated = validateCanvasActorJsonValue(plain, {
          path: "emit.event payload",
          maxBytes: CANVAS_ACTOR_LIMITS.maxEventPayloadBytes,
        });
        if (!validated.valid) {
          throw this.runtimeError(
            "ACTOR_INVALID_EVENT",
            `Invalid event payload: ${validated.errors[0] ?? "invalid payload"}`,
            loc,
          );
        }
        payload = validated.value as CanvasJsonValue;
      }
      if (this.events.length >= this.maxEvents) {
        throw this.runtimeError(
          "ACTOR_LIMIT_EXCEEDED",
          `Behavior exceeds ${this.maxEvents} emitted events.`,
          loc,
        );
      }
      this.events.push({
        name,
        ...(args.length === 2 ? { payload } : {}),
      });
      return null;
    }
    throw this.runtimeError(
      "ACTOR_INVALID_ACTION",
      `emit.${method} is not supported.`,
      loc,
    );
  }
}

/**
 * Parses a behavior DSL program without executing it.
 *
 * @param source Behavior DSL source text.
 * @returns Parse outcome with structured actor diagnostics.
 */
export function parseCanvasBehaviorProgram(
  source: string,
): CanvasBehaviorParseResult {
  try {
    parseScriptProgramInternal(source, BEHAVIOR_PROGRAM_OPTIONS);
    return { ok: true, diagnostics: [] };
  } catch (error: unknown) {
    if (error instanceof ScriptSyntaxError) {
      return {
        ok: false,
        diagnostics: [
          mapScriptDiagnostic(
            {
              code: error.code,
              message: error.message,
              line: error.line,
              column: error.column,
            },
            "syntax",
          ),
        ],
      };
    }
    return {
      ok: false,
      diagnostics: [
        behaviorDiagnostic(
          "ACTOR_SYNTAX_ERROR",
          error instanceof Error ? error.message : "Invalid behavior program.",
          1,
          1,
        ),
      ],
    };
  }
}

/**
 * Executes a bounded behavior DSL program deterministically for one actor tick.
 *
 * @param source Behavior DSL program source.
 * @param context Deterministic self/state/world/events/time context.
 * @param options Optional lowered execution/action limits.
 * @returns Normalized state/actions/events, usage and structured diagnostics.
 */
export function executeCanvasBehaviorProgram(
  source: string,
  context: CanvasBehaviorContext,
  options: CanvasBehaviorExecutionOptions = {},
): CanvasBehaviorResult {
  const validatedContext = validateBehaviorContext(context);
  if (!validatedContext.ok) {
    let fallbackState: Record<string, CanvasJsonValue> = {};
    if (isPlainRecord(context) && isPlainRecord(context.state)) {
      fallbackState = clonePreviousState(context.state);
    }
    return {
      ok: false,
      state: fallbackState,
      actions: [],
      events: [],
      usage: zeroUsage(),
      diagnostics: validatedContext.diagnostics,
    };
  }
  const normalized = validatedContext.context;
  const fallbackState = clonePreviousState(normalized.state);
  let statements: readonly ScriptStatement[];
  try {
    statements = parseScriptProgramInternal(
      source,
      BEHAVIOR_PROGRAM_OPTIONS,
    ).statements;
  } catch (error: unknown) {
    if (error instanceof ScriptSyntaxError) {
      return {
        ok: false,
        state: fallbackState,
        actions: [],
        events: [],
        usage: zeroUsage(),
        diagnostics: [
          mapScriptDiagnostic(
            {
              code: error.code,
              message: error.message,
              line: error.line,
              column: error.column,
            },
            "syntax",
          ),
        ],
      };
    }
    return {
      ok: false,
      state: fallbackState,
      actions: [],
      events: [],
      usage: zeroUsage(),
      diagnostics: [
        behaviorDiagnostic(
          "ACTOR_SYNTAX_ERROR",
          error instanceof Error ? error.message : "Invalid behavior program.",
          1,
          1,
        ),
      ],
    };
  }
  const readOnlyObjects = new WeakSet<object>();
  const interpreter = new BehaviorInterpreter(
    statements,
    normalized,
    options,
    readOnlyObjects,
  );
  try {
    interpreter.execute();
  } catch (error: unknown) {
    const usage = interpreter.getUsage();
    if (error instanceof ScriptRuntimeError) {
      return {
        ok: false,
        state: fallbackState,
        actions: [],
        events: [],
        usage,
        diagnostics: [
          mapScriptDiagnostic(
            {
              code: error.code,
              message: error.message,
              line: error.line,
              column: error.column,
            },
            "runtime",
          ),
        ],
      };
    }
    return {
      ok: false,
      state: fallbackState,
      actions: [],
      events: [],
      usage,
      diagnostics: [
        behaviorDiagnostic(
          "ACTOR_RUNTIME_ERROR",
          error instanceof Error ? error.message : "Behavior execution failed.",
          1,
          1,
        ),
      ],
    };
  }
  const usage = interpreter.getUsage();
  const stateResult = validateCanvasActorJsonValue(
    interpreter.getStateObject(),
    {
      path: "state",
      maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
      requireObject: true,
    },
  );
  if (
    !stateResult.valid ||
    stateResult.value === null ||
    typeof stateResult.value !== "object" ||
    Array.isArray(stateResult.value)
  ) {
    const limitExceeded = stateResult.errors.some(
      (message) =>
        message.includes("exceeds") || message.includes("nesting depth"),
    );
    return {
      ok: false,
      state: fallbackState,
      actions: [],
      events: [],
      usage,
      diagnostics: [
        behaviorDiagnostic(
          limitExceeded ? "ACTOR_LIMIT_EXCEEDED" : "ACTOR_RUNTIME_ERROR",
          stateResult.errors[0] ?? "Behavior state must be a safe JSON object.",
          1,
          1,
        ),
      ],
    };
  }
  return {
    ok: true,
    state: stateResult.value as Record<string, CanvasJsonValue>,
    actions: interpreter.getActions(),
    events: interpreter.getEvents(),
    usage,
    diagnostics: [],
  };
}

/**
 * Validates and normalizes a plugin or external behavior output envelope
 * (`{ state?, action?, actions?, events? }`) with fail-closed semantics.
 *
 * @param raw Raw behavior output envelope.
 * @param options Previous state, source node id and bounds.
 * @returns Normalized behavior result; invalid outputs keep previous state.
 */
export function normalizeCanvasBehaviorResult(
  raw: unknown,
  options: CanvasBehaviorNormalizeOptions = {},
): CanvasBehaviorResult {
  const previousState = clonePreviousState(options.previousState ?? {});
  const maxActions = clampScriptLimit(
    options.maxActions ?? CANVAS_ACTOR_LIMITS.maxActionsPerExecution,
    CANVAS_ACTOR_LIMITS.maxActionsPerExecution,
  );
  const maxEvents = clampScriptLimit(
    options.maxEvents ?? CANVAS_ACTOR_LIMITS.maxEventsPerExecution,
    CANVAS_ACTOR_LIMITS.maxEventsPerExecution,
  );
  const fail = (code: string, message: string): CanvasBehaviorResult => ({
    ok: false,
    state: previousState,
    actions: [],
    events: [],
    usage: zeroUsage(),
    diagnostics: [behaviorDiagnostic(code, message, 1, 1)],
  });
  if (!isPlainRecord(raw)) {
    return fail(
      "ACTOR_INVALID_OUTPUT",
      "Behavior output must be a plain object.",
    );
  }
  for (const key of Object.keys(raw)) {
    if (
      key !== "state" &&
      key !== "action" &&
      key !== "actions" &&
      key !== "events"
    ) {
      return fail(
        "ACTOR_INVALID_OUTPUT",
        `Behavior output contains unsupported field "${key}".`,
      );
    }
  }
  let state = previousState;
  if (raw.state !== undefined) {
    const validated = validateCanvasActorJsonValue(raw.state, {
      path: "state",
      maxBytes: CANVAS_ACTOR_LIMITS.maxStateBytes,
      requireObject: true,
    });
    if (
      !validated.valid ||
      validated.value === null ||
      typeof validated.value !== "object" ||
      Array.isArray(validated.value)
    ) {
      const limitExceeded = validated.errors.some(
        (message) =>
          message.includes("exceeds") || message.includes("nesting depth"),
      );
      return fail(
        limitExceeded ? "ACTOR_LIMIT_EXCEEDED" : "ACTOR_INVALID_OUTPUT",
        validated.errors[0] ?? "Behavior state must be a safe JSON object.",
      );
    }
    state = validated.value as Record<string, CanvasJsonValue>;
  }
  const rawActions: unknown[] = [];
  if (raw.action !== undefined) {
    rawActions.push(raw.action);
  }
  if (raw.actions !== undefined) {
    if (!Array.isArray(raw.actions)) {
      return fail("ACTOR_INVALID_OUTPUT", "Behavior actions must be an array.");
    }
    if (raw.actions.length > maxActions) {
      return fail(
        "ACTOR_LIMIT_EXCEEDED",
        `Behavior actions exceed ${maxActions} entries.`,
      );
    }
    rawActions.push(...(raw.actions as readonly unknown[]));
  }
  if (rawActions.length > maxActions) {
    return fail(
      "ACTOR_LIMIT_EXCEEDED",
      `Behavior actions exceed ${maxActions} entries.`,
    );
  }
  const actions: CanvasActorAction[] = [];
  for (let index = 0; index < rawActions.length; index += 1) {
    const validated = validateCanvasActorAction(rawActions[index], {
      ...(options.actionValidationOptions ?? {}),
      path: `actions[${index}]`,
    });
    if (!validated.valid || validated.action === null) {
      return fail(
        validated.errors.some((message) => message.includes("exceed"))
          ? "ACTOR_LIMIT_EXCEEDED"
          : "ACTOR_INVALID_ACTION",
        validated.errors[0] ?? "Behavior action is invalid.",
      );
    }
    actions.push(validated.action);
  }
  let events: CanvasBehaviorEvent[] = [];
  if (raw.events !== undefined) {
    if (!Array.isArray(raw.events)) {
      return fail("ACTOR_INVALID_OUTPUT", "Behavior events must be an array.");
    }
    if (raw.events.length > maxEvents) {
      return fail(
        "ACTOR_LIMIT_EXCEEDED",
        `Behavior events exceed ${maxEvents} entries.`,
      );
    }
    events = [];
    const rawEvents = raw.events as readonly unknown[];
    for (let index = 0; index < rawEvents.length; index += 1) {
      const item = rawEvents[index];
      if (!isPlainRecord(item)) {
        return fail(
          "ACTOR_INVALID_OUTPUT",
          `Behavior events[${index}] must be a plain object.`,
        );
      }
      for (const key of Object.keys(item)) {
        if (key !== "name" && key !== "payload") {
          return fail(
            "ACTOR_INVALID_OUTPUT",
            `Behavior events[${index}] contains unsupported field "${key}".`,
          );
        }
      }
      if (
        typeof item.name !== "string" ||
        !SAFE_EVENT_NAME_RE.test(item.name)
      ) {
        return fail(
          "ACTOR_INVALID_OUTPUT",
          `Behavior events[${index}].name must be a safe event token.`,
        );
      }
      let payload: CanvasJsonValue | undefined;
      if (item.payload !== undefined) {
        const validated = validateCanvasActorJsonValue(item.payload, {
          path: `events[${index}].payload`,
          maxBytes: CANVAS_ACTOR_LIMITS.maxEventPayloadBytes,
        });
        if (!validated.valid) {
          const limitExceeded = validated.errors.some(
            (message) =>
              message.includes("exceeds") || message.includes("nesting depth"),
          );
          return fail(
            limitExceeded ? "ACTOR_LIMIT_EXCEEDED" : "ACTOR_INVALID_OUTPUT",
            validated.errors[0] ??
              `Behavior events[${index}].payload is invalid.`,
          );
        }
        payload = validated.value as CanvasJsonValue;
      }
      events.push({
        name: item.name,
        ...(item.payload !== undefined ? { payload } : {}),
        ...(options.sourceNodeId !== undefined
          ? { sourceNodeId: options.sourceNodeId }
          : {}),
      });
    }
  }
  return {
    ok: true,
    state,
    actions,
    events,
    usage: zeroUsage(),
    diagnostics: [],
  };
}

/** Re-exported behavior DSL language metadata for convenience. */
export const CANVAS_BEHAVIOR_DSL = {
  language: CANVAS_BEHAVIOR_DSL_LANGUAGE,
  version: CANVAS_BEHAVIOR_DSL_VERSION,
} as const;
