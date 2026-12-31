/**
 * Bounded, browser-safe generator DSL (`kveria-motion-dsl` v1).
 *
 * Pure TypeScript lexer/parser/interpreter shared with the actor behavior DSL
 * via the internal safe-script engine. No `eval`/`new Function`, no host globals
 * and strict step/depth/loop/output budgets. Emitted Canvas elements are
 * normalized through {@link normalizeCanvasGeneratorOutput} and prefixed
 * deterministically with the source generator node id.
 */
import {
  CANVAS_DEFAULT_LAYER_IDS,
  CANVAS_LIMITS,
  CANVAS_MOTION_LIMITS,
  CANVAS_STROKE_TOOLS,
} from "./limits.ts";
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasGeneratorData,
  CanvasGeneratorOutput,
  CanvasMotionEasing,
  CanvasMotionKeyframe,
  CanvasMotionTarget,
  CanvasMotionTargetKind,
  CanvasMotionTrack,
  CanvasMotionValue,
  CanvasNode,
  CanvasNodeStyle,
  CanvasStroke,
  CanvasStrokePoint,
  CanvasTimeline,
} from "./types.ts";
import type { CanvasCommand } from "./history.ts";
import {
  assertValidCanvasDocument,
  isValidCanvasColor,
  isValidCanvasId,
  isValidCanvasMotionEasing,
  isValidCanvasMotionPropertyValue,
  validateCanvasGeneratorData,
} from "./validation.ts";
import {
  BUILTIN_NAMES,
  FORBIDDEN_PROPERTY_KEYS,
  MAX_DSL_COLLECTION_ENTRIES,
  MAX_DSL_STRING_CHARS,
  ScriptInterpreter,
  ScriptRuntimeError,
  ScriptSyntaxError,
  containsUnsafeMarkup,
  createScriptDiagnostic,
  isDslObject,
  isPlainRecord,
  parseScriptProgramInternal,
  type ScriptProgramOptions,
  type ScriptSourceLocation,
  type ScriptStatement,
  type ScriptValue,
} from "./script-engine.ts";

/** Canonical generator DSL language identifier. */
export const CANVAS_MOTION_DSL_LANGUAGE = "kveria-motion-dsl" as const;

/** Canonical generator DSL language version. */
export const CANVAS_MOTION_DSL_VERSION = 1 as const;

/** Structured DSL parse/validation/execution diagnostic. */
export interface CanvasGeneratorDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  readonly column: number;
}

/** Result of syntax-checking a generator DSL program. */
export interface CanvasGeneratorParseResult {
  readonly ok: boolean;
  readonly diagnostics: readonly CanvasGeneratorDiagnostic[];
}

/** Deterministic execution context passed to generator programs. */
export interface CanvasGeneratorContext {
  readonly sourceNodeId: string;
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed: number;
  readonly existingNodeIds?: readonly string[];
}

/** Optional execution-limit overrides (clamped to hard maximums). */
export interface CanvasGeneratorExecutionOptions {
  readonly maxSteps?: number;
  readonly maxLoopIterations?: number;
  readonly maxDepth?: number;
}

/** Resource usage counters reported by generator execution. */
export interface CanvasGeneratorUsage {
  readonly steps: number;
  readonly operations: number;
  readonly iterations: number;
}

/** Result of executing a generator DSL program. */
export interface CanvasGeneratorExecutionResult {
  readonly ok: boolean;
  readonly output: CanvasGeneratorOutput;
  readonly diagnostics: readonly CanvasGeneratorDiagnostic[];
  readonly usage: CanvasGeneratorUsage;
}

/** Options accepted by {@link normalizeCanvasGeneratorOutput}. */
export interface CanvasGeneratorNormalizeOptions {
  readonly sourceNodeId: string;
  readonly document?: CanvasDocument;
  readonly existingNodeIds?: readonly string[];
}

/** Result of normalizing generator output against Canvas core rules. */
export interface CanvasGeneratorNormalizeResult {
  readonly ok: boolean;
  readonly output: CanvasGeneratorOutput;
  readonly errors: readonly CanvasGeneratorDiagnostic[];
}

/** Options accepted by {@link runCanvasGeneratorNode}. */
export interface CanvasGeneratorNodeRunOptions {
  readonly timeMs?: number;
  readonly pluginOutput?: unknown;
}

/** Execution metadata returned by {@link runCanvasGeneratorNode}. */
export interface CanvasGeneratorNodeRunExecution {
  readonly sourceNodeId: string;
  readonly engine: "dsl" | "plugin";
  readonly mode: "live" | "bake";
  readonly timeMs: number;
  readonly frame: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly seed: number;
  readonly diagnostics: readonly CanvasGeneratorDiagnostic[];
  readonly usage: CanvasGeneratorUsage;
}

/** Result of preparing a `generator/bake` command for a generator node. */
export interface CanvasGeneratorNodeRunResult {
  readonly ok: boolean;
  readonly command?: CanvasCommand;
  readonly execution: CanvasGeneratorNodeRunExecution;
}

const NODE_EMIT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "typeVersion",
  "x",
  "y",
  "width",
  "height",
  "title",
  "text",
  "data",
  "style",
  "layerId",
  "zIndex",
]);

const EDGE_EMIT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "source",
  "target",
  "sourcePort",
  "targetPort",
  "type",
  "label",
  "dataType",
]);

const STROKE_EMIT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "points",
  "tool",
  "color",
  "width",
  "opacity",
  "layerId",
]);

const TRACK_EMIT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "targetKind",
  "target",
  "property",
  "keyframes",
]);

const KEYFRAME_EMIT_KEYS: ReadonlySet<string> = new Set([
  "timeMs",
  "value",
  "easing",
]);

const NODE_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "typeVersion",
  "position",
  "x",
  "y",
  "size",
  "width",
  "height",
  "data",
  "title",
  "text",
  "style",
  "layerId",
  "zIndex",
]);

const EDGE_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "typeVersion",
  "source",
  "target",
  "sourcePort",
  "targetPort",
  "type",
  "label",
  "dataType",
  "layerId",
  "style",
]);

const STROKE_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "layerId",
  "tool",
  "points",
  "color",
  "width",
  "opacity",
]);

const TRACK_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "target",
  "targetKind",
  "property",
  "keyframes",
  "extensions",
]);

const KEYFRAME_OUTPUT_KEYS: ReadonlySet<string> = new Set([
  "id",
  "timeMs",
  "value",
  "easing",
]);

function diagnostic(
  code: string,
  message: string,
  line: number,
  column: number,
): CanvasGeneratorDiagnostic {
  return createScriptDiagnostic(code, message, line, column);
}

const GENERATOR_PREDECLARED_NAMES: ReadonlySet<string> = new Set([
  "timeMs",
  "timeSec",
  "frame",
  "fps",
  "durationMs",
  "durationSec",
  "seed",
  "PI",
  "TAU",
]);

const GENERATOR_RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...GENERATOR_PREDECLARED_NAMES,
  ...BUILTIN_NAMES,
  "emit",
]);

const GENERATOR_PROGRAM_OPTIONS: ScriptProgramOptions = {
  maxProgramChars: CANVAS_MOTION_LIMITS.maxProgramChars,
  programLabel: "Generator program",
  maxDepth: CANVAS_MOTION_LIMITS.maxDepth,
  reservedNames: GENERATOR_RESERVED_NAMES,
};

function usageDefault(): CanvasGeneratorUsage {
  return { steps: 0, operations: 0, iterations: 0 };
}

function emptyGeneratorOutput(): CanvasGeneratorOutput {
  return { nodes: [], edges: [], strokes: [], tracks: [] };
}

function clampLimit(value: number | undefined, hard: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return hard;
  }
  return Math.min(hard, Math.floor(value));
}

/**
 * Builds a deterministic prefixed id for generated elements/tracks.
 *
 * @param sourceNodeId Source generator node id.
 * @param localId Local emitted id.
 * @returns Valid Canvas id prefixed with the generator node id.
 */
export function buildGeneratedCanvasId(
  sourceNodeId: string,
  localId: string,
): string {
  const raw = `${sourceNodeId}:${localId}`;
  if (raw.length <= CANVAS_LIMITS.maxIdLength) {
    return raw;
  }
  const hash = fnv1aHex(raw).slice(0, 8);
  const tail = localId.slice(-40);
  const suffix = `:gn${hash}:${tail}`;
  const prefixBudget = Math.max(1, CANVAS_LIMITS.maxIdLength - suffix.length);
  return `${sourceNodeId.slice(0, prefixBudget)}${suffix}`.slice(
    0,
    CANVAS_LIMITS.maxIdLength,
  );
}

function isGeneratedPrefixedId(sourceNodeId: string, id: string): boolean {
  return id.startsWith(`${sourceNodeId}:`) || /:gn[0-9a-f]{8}:/i.test(id);
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Parses a generator DSL program without executing it.
 *
 * @param source Generator DSL source text.
 * @returns Parse outcome with structured diagnostics.
 */
export function parseCanvasGeneratorProgram(
  source: string,
): CanvasGeneratorParseResult {
  try {
    parseScriptProgramInternal(source, GENERATOR_PROGRAM_OPTIONS);
    return { ok: true, diagnostics: [] };
  } catch (error: unknown) {
    if (error instanceof ScriptSyntaxError) {
      return {
        ok: false,
        diagnostics: [
          diagnostic(error.code, error.message, error.line, error.column),
        ],
      };
    }
    return {
      ok: false,
      diagnostics: [
        diagnostic(
          "SYNTAX_ERROR",
          error instanceof Error ? error.message : "Invalid generator program.",
          1,
          1,
        ),
      ],
    };
  }
}

class GeneratorInterpreter extends ScriptInterpreter {
  private readonly rawNodes: Record<string, unknown>[] = [];
  private readonly rawEdges: Record<string, unknown>[] = [];
  private readonly rawStrokes: Record<string, unknown>[] = [];
  private readonly rawTracks: Record<string, unknown>[] = [];
  private emittedKeyframeCount = 0;

  constructor(
    statements: readonly ScriptStatement[],
    context: CanvasGeneratorContext,
    options: CanvasGeneratorExecutionOptions,
  ) {
    super(statements, {
      seed: context.seed,
      predeclared: [
        { name: "timeMs", value: context.timeMs },
        { name: "timeSec", value: context.timeMs / 1000 },
        { name: "frame", value: context.frame },
        { name: "fps", value: context.fps },
        { name: "durationMs", value: context.durationMs },
        { name: "durationSec", value: context.durationMs / 1000 },
        { name: "seed", value: context.seed },
        { name: "PI", value: Math.PI },
        { name: "TAU", value: Math.PI * 2 },
      ],
      reservedNames: GENERATOR_RESERVED_NAMES,
      maxSteps: clampLimit(options.maxSteps, CANVAS_MOTION_LIMITS.maxSteps),
      maxLoopIterations: clampLimit(
        options.maxLoopIterations,
        CANVAS_MOTION_LIMITS.maxLoopIterations,
      ),
      maxDepth: clampLimit(options.maxDepth, CANVAS_MOTION_LIMITS.maxDepth),
      emitIdentifierMessage:
        "emit is only accessible through emit.node/edge/stroke/track calls.",
    });
  }

  getRawOutput(): {
    readonly nodes: readonly Record<string, unknown>[];
    readonly edges: readonly Record<string, unknown>[];
    readonly strokes: readonly Record<string, unknown>[];
    readonly tracks: readonly Record<string, unknown>[];
  } {
    return {
      nodes: this.rawNodes,
      edges: this.rawEdges,
      strokes: this.rawStrokes,
      tracks: this.rawTracks,
    };
  }

  protected override onEmit(
    method: string,
    args: readonly ScriptValue[],
    loc: ScriptSourceLocation,
  ): ScriptValue {
    if (args.length !== 1) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit.${method} expects exactly one object argument.`,
        loc,
      );
    }
    this.handleEmit(method, args[0] ?? null, loc);
    return null;
  }

  private requireEmitObject(
    value: ScriptValue,
    method: string,
    loc: ScriptSourceLocation,
  ): { [key: string]: ScriptValue } {
    if (!isDslObject(value)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit.${method} expects an object argument.`,
        loc,
      );
    }
    const keys = Object.keys(value);
    const allowed =
      method === "node"
        ? NODE_EMIT_KEYS
        : method === "edge"
          ? EDGE_EMIT_KEYS
          : method === "stroke"
            ? STROKE_EMIT_KEYS
            : TRACK_EMIT_KEYS;
    for (const key of keys) {
      if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
        throw this.runtimeError(
          "FORBIDDEN_KEY",
          `emit.${method} contains forbidden key "${key}".`,
          loc,
        );
      }
      if (!allowed.has(key)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit.${method} does not accept field "${key}".`,
          loc,
        );
      }
    }
    return value;
  }

  private readOptionalString(
    value: ScriptValue | undefined,
    field: string,
    loc: ScriptSourceLocation,
    maxChars: number,
    allowEmpty: boolean,
    allowNewlines: boolean,
  ): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== "string") {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit field "${field}" must be a string.`,
        loc,
      );
    }
    return this.validateSafeText(
      value,
      field,
      loc,
      maxChars,
      allowEmpty,
      allowNewlines,
    );
  }

  private validateSafeText(
    value: string,
    field: string,
    loc: ScriptSourceLocation,
    maxChars: number,
    allowEmpty: boolean,
    allowNewlines: boolean,
  ): string {
    if (value.length > maxChars) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit field "${field}" exceeds ${maxChars} characters.`,
        loc,
      );
    }
    if (!allowEmpty && value.trim().length === 0) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit field "${field}" must not be empty.`,
        loc,
      );
    }
    const badControl = allowNewlines
      ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
      : /[\u0000-\u001f\u007f]/.test(value);
    if (badControl) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit field "${field}" contains control characters.`,
        loc,
      );
    }
    if (containsUnsafeMarkup(value)) {
      throw this.runtimeError(
        "UNSAFE_CONTENT",
        `emit field "${field}" contains unsafe markup or URI schemes.`,
        loc,
      );
    }
    return value;
  }

  private toSafeJson(
    value: ScriptValue,
    field: string,
    loc: ScriptSourceLocation,
    depth = 0,
  ): unknown {
    if (depth > CANVAS_MOTION_LIMITS.maxDepth) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `emit field "${field}" exceeds maximum nesting depth.`,
        loc,
      );
    }
    if (value === null || typeof value === "boolean") {
      return value;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit field "${field}" contains a non-finite number.`,
          loc,
        );
      }
      return value;
    }
    if (typeof value === "string") {
      return this.validateSafeText(
        value,
        field,
        loc,
        MAX_DSL_STRING_CHARS,
        true,
        true,
      );
    }
    if (Array.isArray(value)) {
      if (value.length > MAX_DSL_COLLECTION_ENTRIES) {
        throw this.runtimeError(
          "LIMIT_EXCEEDED",
          `emit field "${field}" exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
          loc,
        );
      }
      return value.map((item) => this.toSafeJson(item, field, loc, depth + 1));
    }
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value);
    if (keys.length > MAX_DSL_COLLECTION_ENTRIES) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `emit field "${field}" exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
        loc,
      );
    }
    for (const key of keys) {
      if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
        throw this.runtimeError(
          "FORBIDDEN_KEY",
          `emit field "${field}" contains forbidden key "${key}".`,
          loc,
        );
      }
      if (/[\u0000-\u001f\u007f]/.test(key)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit field "${field}" contains a control character in a key.`,
          loc,
        );
      }
      out[key] = this.toSafeJson(value[key] ?? null, field, loc, depth + 1);
    }
    return out;
  }

  private readEmitLocalId(
    value: ScriptValue | undefined,
    loc: ScriptSourceLocation,
  ): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== "string" || !isValidCanvasId(value)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit id must be a valid Canvas identifier.",
        loc,
      );
    }
    return value;
  }

  private handleEmit(
    method: string,
    rawValue: ScriptValue,
    loc: ScriptSourceLocation,
  ): void {
    if (
      method !== "node" &&
      method !== "edge" &&
      method !== "stroke" &&
      method !== "track"
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit.${method} is not supported.`,
        loc,
      );
    }
    const raw = this.requireEmitObject(rawValue, method, loc);
    if (method === "node") {
      this.emitNode(raw, loc);
    } else if (method === "edge") {
      this.emitEdge(raw, loc);
    } else if (method === "stroke") {
      this.emitStroke(raw, loc);
    } else {
      this.emitTrack(raw, loc);
    }
  }

  private readStyleObject(
    value: ScriptValue | undefined,
    loc: ScriptSourceLocation,
  ): CanvasNodeStyle | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (!isDslObject(value)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit style must be an object.",
        loc,
      );
    }
    const allowed = new Set([
      "fill",
      "stroke",
      "textColor",
      "opacity",
      "strokeWidth",
      "fontSize",
    ]);
    const style: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit style field "${key}" is not supported.`,
          loc,
        );
      }
      const field = value[key];
      if (key === "fill" || key === "stroke" || key === "textColor") {
        if (typeof field !== "string" || !isValidCanvasColor(field)) {
          throw this.runtimeError(
            "INVALID_EMIT",
            `emit style.${key} must be a safe allowlisted color.`,
            loc,
          );
        }
        style[key] = field;
      } else if (key === "opacity") {
        if (
          typeof field !== "number" ||
          !Number.isFinite(field) ||
          field < 0 ||
          field > 1
        ) {
          throw this.runtimeError(
            "INVALID_EMIT",
            "emit style.opacity must be in [0, 1].",
            loc,
          );
        }
        style.opacity = field;
      } else if (key === "strokeWidth") {
        if (
          typeof field !== "number" ||
          !Number.isFinite(field) ||
          field < CANVAS_LIMITS.minStrokeWidth ||
          field > CANVAS_LIMITS.maxStrokeWidth
        ) {
          throw this.runtimeError(
            "INVALID_EMIT",
            "emit style.strokeWidth is out of bounds.",
            loc,
          );
        }
        style.strokeWidth = field;
      } else if (key === "fontSize") {
        if (
          typeof field !== "number" ||
          !Number.isFinite(field) ||
          field < CANVAS_MOTION_LIMITS.minFontSize ||
          field > CANVAS_MOTION_LIMITS.maxFontSize
        ) {
          throw this.runtimeError(
            "INVALID_EMIT",
            "emit style.fontSize is out of bounds.",
            loc,
          );
        }
        style.fontSize = field;
      }
    }
    return style as CanvasNodeStyle;
  }

  private readRawEasing(
    value: ScriptValue,
    loc: ScriptSourceLocation,
  ): CanvasMotionEasing {
    if (!isDslObject(value)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit easing must be an object.",
        loc,
      );
    }
    const rawObject: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      rawObject[key] = this.toSafeJson(value[key] ?? null, "easing", loc);
    }
    if (!isValidCanvasMotionEasing(rawObject)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit easing is not a valid easing descriptor.",
        loc,
      );
    }
    return {
      type: rawObject.type as CanvasMotionEasing["type"],
      ...(rawObject.type === "cubicBezier" && Array.isArray(rawObject.bezier)
        ? {
            bezier: rawObject.bezier as readonly [
              number,
              number,
              number,
              number,
            ],
          }
        : {}),
    } as CanvasMotionEasing;
  }

  private emitNode(
    input: { [key: string]: ScriptValue },
    loc: ScriptSourceLocation,
  ): void {
    if (this.rawNodes.length + 1 > CANVAS_MOTION_LIMITS.maxOutputNodes) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Generator exceeds ${CANVAS_MOTION_LIMITS.maxOutputNodes} emitted nodes.`,
        loc,
      );
    }
    const id = this.readEmitLocalId(input.id, loc);
    const typeRaw = input.type === undefined ? "note" : input.type;
    if (
      typeof typeRaw !== "string" ||
      !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(typeRaw)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node type must be a safe node type token.",
        loc,
      );
    }
    const typeVersionRaw =
      input.typeVersion === undefined ? 1 : input.typeVersion;
    if (
      typeof typeVersionRaw !== "number" ||
      !Number.isInteger(typeVersionRaw) ||
      typeVersionRaw < 1 ||
      typeVersionRaw > 100000
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node typeVersion must be a positive integer.",
        loc,
      );
    }
    const x = input.x;
    const y = input.y;
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      Math.abs(x) > CANVAS_LIMITS.maxCoordinate
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node x must be a finite coordinate.",
        loc,
      );
    }
    if (
      typeof y !== "number" ||
      !Number.isFinite(y) ||
      Math.abs(y) > CANVAS_LIMITS.maxCoordinate
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node y must be a finite coordinate.",
        loc,
      );
    }
    const width = input.width;
    const height = input.height;
    if (
      width !== undefined &&
      (typeof width !== "number" ||
        !Number.isFinite(width) ||
        width <= 0 ||
        width > CANVAS_LIMITS.maxNodeSize)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node width is out of bounds.",
        loc,
      );
    }
    if (
      height !== undefined &&
      (typeof height !== "number" ||
        !Number.isFinite(height) ||
        height <= 0 ||
        height > CANVAS_LIMITS.maxNodeSize)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node height is out of bounds.",
        loc,
      );
    }
    const data: Record<string, unknown> = {};
    if (input.data !== undefined) {
      if (!isDslObject(input.data)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.node data must be an object.",
          loc,
        );
      }
      const safe = this.toSafeJson(input.data, "data", loc);
      if (!isPlainRecord(safe)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.node data must be an object.",
          loc,
        );
      }
      Object.assign(data, safe);
    }
    const title = this.readOptionalString(
      input.title,
      "title",
      loc,
      CANVAS_LIMITS.maxTitleChars,
      true,
      false,
    );
    const text = this.readOptionalString(
      input.text,
      "text",
      loc,
      CANVAS_LIMITS.maxTextChars,
      true,
      true,
    );
    if (title !== undefined) {
      data.title = title;
    }
    if (text !== undefined) {
      data.text = text;
    }
    if (typeRaw === "note" && typeof data.text !== "string") {
      data.text = "";
    }
    if (typeRaw === "group" && typeof data.title !== "string") {
      data.title = "Group";
    }
    if (typeRaw === "generator") {
      const generatorErrors: string[] = [];
      validateCanvasGeneratorData(data, "data", generatorErrors);
      if (generatorErrors.length > 0) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit.node generator data is invalid: ${generatorErrors[0] ?? "invalid"}`,
          loc,
        );
      }
    }
    const style = this.readStyleObject(input.style, loc);
    const layerId = this.readEmitLocalId(input.layerId, loc);
    const zIndexRaw = input.zIndex;
    if (
      zIndexRaw !== undefined &&
      (typeof zIndexRaw !== "number" ||
        !Number.isInteger(zIndexRaw) ||
        zIndexRaw < -1_000_000 ||
        zIndexRaw > 1_000_000)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.node zIndex must be a bounded integer.",
        loc,
      );
    }
    const rawNode: Record<string, unknown> = {
      ...(id !== undefined ? { id } : {}),
      type: typeRaw,
      typeVersion: typeVersionRaw,
      position: { x, y },
      ...(width !== undefined || height !== undefined
        ? {
            size: {
              ...(width !== undefined ? { width } : {}),
              ...(height !== undefined ? { height } : {}),
            },
          }
        : {}),
      data,
      ...(style !== undefined ? { style } : {}),
      ...(layerId !== undefined ? { layerId } : {}),
      ...(zIndexRaw !== undefined ? { zIndex: zIndexRaw } : {}),
    };
    this.rawNodes.push(rawNode);
  }

  private emitEdge(
    input: { [key: string]: ScriptValue },
    loc: ScriptSourceLocation,
  ): void {
    if (this.rawEdges.length + 1 > CANVAS_MOTION_LIMITS.maxOutputEdges) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Generator exceeds ${CANVAS_MOTION_LIMITS.maxOutputEdges} emitted edges.`,
        loc,
      );
    }
    const id = this.readEmitLocalId(input.id, loc);
    const source = input.source;
    const target = input.target;
    if (typeof source !== "string" || !isValidCanvasId(source)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.edge source must be a valid node id.",
        loc,
      );
    }
    if (typeof target !== "string" || !isValidCanvasId(target)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.edge target must be a valid node id.",
        loc,
      );
    }
    const sourcePort = this.readOptionalPort(
      input.sourcePort,
      "sourcePort",
      loc,
    );
    const targetPort = this.readOptionalPort(
      input.targetPort,
      "targetPort",
      loc,
    );
    const typeRaw = input.type === undefined ? "default" : input.type;
    if (
      typeof typeRaw !== "string" ||
      !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(typeRaw)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.edge type must be a safe edge type token.",
        loc,
      );
    }
    const label = this.readOptionalString(
      input.label,
      "label",
      loc,
      CANVAS_LIMITS.maxTitleChars,
      true,
      false,
    );
    let dataType: string | undefined;
    if (input.dataType !== undefined) {
      if (
        typeof input.dataType !== "string" ||
        !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(input.dataType)
      ) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.edge dataType must be a safe token.",
          loc,
        );
      }
      dataType = input.dataType;
    }
    this.rawEdges.push({
      ...(id !== undefined ? { id } : {}),
      source,
      target,
      ...(sourcePort !== undefined ? { sourcePort } : {}),
      ...(targetPort !== undefined ? { targetPort } : {}),
      type: typeRaw,
      ...(label !== undefined ? { label } : {}),
      ...(dataType !== undefined ? { dataType } : {}),
    });
  }

  private readOptionalPort(
    value: ScriptValue | undefined,
    field: string,
    loc: ScriptSourceLocation,
  ): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== "string" || !isValidCanvasId(value)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit.edge ${field} must be a valid port id.`,
        loc,
      );
    }
    return value;
  }

  private emitStroke(
    input: { [key: string]: ScriptValue },
    loc: ScriptSourceLocation,
  ): void {
    if (this.rawStrokes.length + 1 > CANVAS_MOTION_LIMITS.maxOutputStrokes) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Generator exceeds ${CANVAS_MOTION_LIMITS.maxOutputStrokes} emitted strokes.`,
        loc,
      );
    }
    const id = this.readEmitLocalId(input.id, loc);
    const rawPoints = input.points;
    if (!Array.isArray(rawPoints) || rawPoints.length === 0) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.stroke points must be a non-empty array.",
        loc,
      );
    }
    if (rawPoints.length > CANVAS_LIMITS.maxPointsPerStroke) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `emit.stroke exceeds ${CANVAS_LIMITS.maxPointsPerStroke} points.`,
        loc,
      );
    }
    const points: CanvasStrokePoint[] = [];
    for (const point of rawPoints) {
      if (!Array.isArray(point) || point.length < 2 || point.length > 3) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.stroke points must be [x, y] or [x, y, pressure].",
          loc,
        );
      }
      const px = point[0];
      const py = point[1];
      if (
        typeof px !== "number" ||
        !Number.isFinite(px) ||
        Math.abs(px) > CANVAS_LIMITS.maxCoordinate ||
        typeof py !== "number" ||
        !Number.isFinite(py) ||
        Math.abs(py) > CANVAS_LIMITS.maxCoordinate
      ) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.stroke point coordinates are out of bounds.",
          loc,
        );
      }
      if (point.length === 3 && point[2] !== undefined) {
        const pressure = point[2];
        if (
          typeof pressure !== "number" ||
          !Number.isFinite(pressure) ||
          pressure < 0 ||
          pressure > 1
        ) {
          throw this.runtimeError(
            "INVALID_EMIT",
            "emit.stroke point pressure must be in [0, 1].",
            loc,
          );
        }
        points.push([px, py, pressure]);
      } else {
        points.push([px, py]);
      }
    }
    const toolRaw = input.tool === undefined ? "pen" : input.tool;
    if (
      typeof toolRaw !== "string" ||
      !(CANVAS_STROKE_TOOLS as readonly string[]).includes(toolRaw)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.stroke tool must be pen or highlighter.",
        loc,
      );
    }
    const tool = toolRaw as CanvasStroke["tool"];
    const colorRaw = input.color === undefined ? "#141820" : input.color;
    if (typeof colorRaw !== "string" || !isValidCanvasColor(colorRaw)) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.stroke color must be a safe allowlisted color.",
        loc,
      );
    }
    const widthRaw =
      input.width === undefined
        ? tool === "highlighter"
          ? 14
          : 2
        : input.width;
    if (
      typeof widthRaw !== "number" ||
      !Number.isFinite(widthRaw) ||
      widthRaw < CANVAS_LIMITS.minStrokeWidth ||
      widthRaw > CANVAS_LIMITS.maxStrokeWidth
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.stroke width is out of bounds.",
        loc,
      );
    }
    const opacityRaw =
      input.opacity === undefined
        ? tool === "highlighter"
          ? 0.35
          : 1
        : input.opacity;
    if (
      typeof opacityRaw !== "number" ||
      !Number.isFinite(opacityRaw) ||
      opacityRaw < 0 ||
      opacityRaw > 1
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.stroke opacity must be in [0, 1].",
        loc,
      );
    }
    const layerId = this.readEmitLocalId(input.layerId, loc);
    this.rawStrokes.push({
      ...(id !== undefined ? { id } : {}),
      tool,
      points,
      color: colorRaw,
      width: widthRaw,
      opacity: opacityRaw,
      ...(layerId !== undefined ? { layerId } : {}),
    });
  }

  private emitTrack(
    input: { [key: string]: ScriptValue },
    loc: ScriptSourceLocation,
  ): void {
    if (this.rawTracks.length + 1 > CANVAS_MOTION_LIMITS.maxOutputTracks) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Generator exceeds ${CANVAS_MOTION_LIMITS.maxOutputTracks} emitted tracks.`,
        loc,
      );
    }
    const id = this.readEmitLocalId(input.id, loc);
    const kindRaw = input.targetKind;
    if (
      typeof kindRaw !== "string" ||
      !["node", "edge", "stroke", "layer", "camera"].includes(kindRaw)
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.track targetKind must be node, edge, stroke, layer or camera.",
        loc,
      );
    }
    const kind = kindRaw as CanvasMotionTargetKind;
    const propertyRaw = input.property;
    if (
      typeof propertyRaw !== "string" ||
      (!isValidCanvasMotionPropertyValue(kind, propertyRaw, null) &&
        !isMotionPropertyNameForKind(kind, propertyRaw))
    ) {
      throw this.runtimeError(
        "INVALID_EMIT",
        `emit.track property "${typeof propertyRaw === "string" ? propertyRaw : typeof propertyRaw}" is not animatable for ${kind}.`,
        loc,
      );
    }
    const property = propertyRaw as CanvasMotionTrack["property"];
    let targetId: string | undefined;
    if (kind === "camera") {
      if (
        input.target !== undefined &&
        input.target !== null &&
        input.target !== ""
      ) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track camera tracks must not set target.",
          loc,
        );
      }
    } else {
      if (typeof input.target !== "string" || !isValidCanvasId(input.target)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track target must be a valid target id.",
          loc,
        );
      }
      targetId = input.target;
    }
    const rawKeyframes = input.keyframes;
    if (!Array.isArray(rawKeyframes) || rawKeyframes.length === 0) {
      throw this.runtimeError(
        "INVALID_EMIT",
        "emit.track keyframes must be a non-empty array.",
        loc,
      );
    }
    if (rawKeyframes.length > CANVAS_MOTION_LIMITS.maxKeyframesPerTrack) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `emit.track exceeds ${CANVAS_MOTION_LIMITS.maxKeyframesPerTrack} keyframes.`,
        loc,
      );
    }
    if (
      this.emittedKeyframeCount + rawKeyframes.length >
      CANVAS_MOTION_LIMITS.maxOutputKeyframes
    ) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Generator exceeds ${CANVAS_MOTION_LIMITS.maxOutputKeyframes} emitted keyframes.`,
        loc,
      );
    }
    const keyframes: Record<string, unknown>[] = [];
    let previousTime: number | undefined;
    for (const rawKeyframe of rawKeyframes) {
      if (!isDslObject(rawKeyframe)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track keyframes must be objects.",
          loc,
        );
      }
      for (const key of Object.keys(rawKeyframe)) {
        if (!KEYFRAME_EMIT_KEYS.has(key)) {
          throw this.runtimeError(
            "INVALID_EMIT",
            `emit.track keyframe does not accept field "${key}".`,
            loc,
          );
        }
      }
      const timeMs = rawKeyframe.timeMs;
      if (
        typeof timeMs !== "number" ||
        !Number.isFinite(timeMs) ||
        timeMs < 0 ||
        timeMs > CANVAS_MOTION_LIMITS.maxDurationMs
      ) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track keyframe timeMs is out of bounds.",
          loc,
        );
      }
      if (previousTime !== undefined && timeMs <= previousTime) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track keyframes must be sorted strictly ascending by timeMs.",
          loc,
        );
      }
      previousTime = timeMs;
      const value = rawKeyframe.value;
      if (
        value === undefined ||
        (typeof value === "number" && !Number.isFinite(value)) ||
        (typeof value !== "number" &&
          typeof value !== "string" &&
          typeof value !== "boolean")
      ) {
        throw this.runtimeError(
          "INVALID_EMIT",
          "emit.track keyframe value must be a finite number, safe color string or boolean.",
          loc,
        );
      }
      const motionValue: CanvasMotionValue =
        typeof value === "string"
          ? this.validateSafeText(
              value,
              "keyframe value",
              loc,
              CANVAS_LIMITS.maxTitleChars,
              false,
              false,
            )
          : value;
      if (!isValidCanvasMotionPropertyValue(kind, property, motionValue)) {
        throw this.runtimeError(
          "INVALID_EMIT",
          `emit.track keyframe value is invalid for ${kind} property "${property}".`,
          loc,
        );
      }
      let easing: CanvasMotionEasing | undefined;
      if (rawKeyframe.easing !== undefined) {
        easing = this.readRawEasing(rawKeyframe.easing, loc);
      }
      keyframes.push({
        timeMs,
        value: motionValue,
        ...(easing !== undefined ? { easing } : {}),
      });
    }
    this.emittedKeyframeCount += keyframes.length;
    this.rawTracks.push({
      ...(id !== undefined ? { id } : {}),
      target: {
        kind,
        ...(targetId !== undefined ? { id: targetId } : {}),
      },
      property,
      keyframes,
    });
  }
}

function isMotionPropertyNameForKind(
  kind: CanvasMotionTargetKind,
  property: string,
): boolean {
  const probe: Record<CanvasMotionTargetKind, readonly string[]> = {
    node: [
      "position.x",
      "position.y",
      "width",
      "height",
      "rotation",
      "scale",
      "opacity",
      "fill",
      "stroke",
      "textColor",
      "fontSize",
      "visible",
    ],
    edge: ["opacity", "stroke", "strokeWidth", "drawProgress"],
    stroke: ["opacity", "drawProgress", "width"],
    layer: ["opacity", "visible"],
    camera: ["panX", "panY", "zoom"],
  };
  return probe[kind].includes(property);
}

function defaultNodeSize(type: string): { width: number; height: number } {
  switch (type) {
    case "note":
      return { width: 260, height: 168 };
    case "vault-note":
      return { width: 280, height: 152 };
    case "file":
      return { width: 240, height: 128 };
    case "image":
      return { width: 280, height: 220 };
    case "visual-reference":
      return { width: 280, height: 160 };
    case "evidence":
      return { width: 280, height: 148 };
    case "math":
      return { width: 280, height: 168 };
    case "group":
      return { width: 420, height: 280 };
    case "generator":
      return { width: 300, height: 200 };
    default:
      return { width: 240, height: 140 };
  }
}

function validateOutputSafeString(
  value: string,
  path: string,
  errors: string[],
  options: {
    readonly maxChars: number;
    readonly allowEmpty: boolean;
    readonly allowNewlines: boolean;
  },
): boolean {
  if (value.length > options.maxChars) {
    errors.push(
      `INVALID_OUTPUT: ${path}: must not exceed ${options.maxChars} characters.`,
    );
    return false;
  }
  if (!options.allowEmpty && value.trim().length === 0) {
    errors.push(`INVALID_OUTPUT: ${path}: must not be empty.`);
    return false;
  }
  const pattern = options.allowNewlines
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
    : /[\u0000-\u001f\u007f]/;
  if (pattern.test(value)) {
    errors.push(
      `INVALID_OUTPUT: ${path}: must not contain control characters.`,
    );
    return false;
  }
  if (containsUnsafeMarkup(value)) {
    errors.push(
      `INVALID_OUTPUT: ${path}: must not contain HTML/scripts or unsafe URI schemes.`,
    );
    return false;
  }
  return true;
}

function sanitizeOutputJson(
  value: unknown,
  path: string,
  errors: string[],
  depth = 0,
): unknown {
  if (depth > CANVAS_MOTION_LIMITS.maxDepth) {
    errors.push(`INVALID_OUTPUT: ${path}: exceeds maximum JSON nesting depth.`);
    return null;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      errors.push(`INVALID_OUTPUT: ${path}: must be a finite number.`);
      return null;
    }
    return value;
  }
  if (typeof value === "string") {
    return validateOutputSafeString(value, path, errors, {
      maxChars: CANVAS_LIMITS.maxTextChars,
      allowEmpty: true,
      allowNewlines: true,
    })
      ? value
      : null;
  }
  if (Array.isArray(value)) {
    if (value.length > CANVAS_LIMITS.maxJsonEntries) {
      errors.push(
        `INVALID_OUTPUT: ${path}: must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
      );
      return null;
    }
    return value.map((item, index) =>
      sanitizeOutputJson(item, `${path}[${index}]`, errors, depth + 1),
    );
  }
  if (!isPlainRecord(value)) {
    errors.push(`INVALID_OUTPUT: ${path}: must be a JSON value.`);
    return null;
  }
  const keys = Object.keys(value);
  if (keys.length > CANVAS_LIMITS.maxJsonEntries) {
    errors.push(
      `${path}: must not exceed ${CANVAS_LIMITS.maxJsonEntries} entries.`,
    );
    return null;
  }
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
      errors.push(`INVALID_OUTPUT: ${path}: contains forbidden key "${key}".`);
      continue;
    }
    if (/[\u0000-\u001f\u007f]/.test(key)) {
      errors.push(
        `INVALID_OUTPUT: ${path}: contains control character in key.`,
      );
      continue;
    }
    out[key] = sanitizeOutputJson(
      value[key],
      `${path}.${key}`,
      errors,
      depth + 1,
    );
  }
  return out;
}

function normalizeStyleOutput(
  raw: unknown,
  path: string,
  errors: string[],
): CanvasNodeStyle | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`INVALID_OUTPUT: ${path}: must be an object.`);
    return undefined;
  }
  const allowed = new Set([
    "fill",
    "stroke",
    "textColor",
    "opacity",
    "strokeWidth",
    "fontSize",
  ]);
  const style: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      errors.push(
        `INVALID_OUTPUT: ${path}.${key}: is not a supported style field.`,
      );
      continue;
    }
    const value = raw[key];
    if (key === "fill" || key === "stroke" || key === "textColor") {
      if (!isValidCanvasColor(value)) {
        errors.push(
          `INVALID_OUTPUT: ${path}.${key}: must be a safe allowlisted color.`,
        );
      } else {
        style[key] = value;
      }
    } else if (key === "opacity") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 1
      ) {
        errors.push(`INVALID_OUTPUT: ${path}.opacity: must be in [0, 1].`);
      } else {
        style.opacity = value;
      }
    } else if (key === "strokeWidth") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < CANVAS_LIMITS.minStrokeWidth ||
        value > CANVAS_LIMITS.maxStrokeWidth
      ) {
        errors.push(
          `INVALID_OUTPUT: ${path}.strokeWidth: must be within stroke width bounds.`,
        );
      } else {
        style.strokeWidth = value;
      }
    } else if (key === "fontSize") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < CANVAS_MOTION_LIMITS.minFontSize ||
        value > CANVAS_MOTION_LIMITS.maxFontSize
      ) {
        errors.push(
          `INVALID_OUTPUT: ${path}.fontSize: must be within font size bounds.`,
        );
      } else {
        style.fontSize = value;
      }
    }
  }
  return style as CanvasNodeStyle;
}

function normalizeEasingOutput(
  raw: unknown,
  path: string,
  errors: string[],
): CanvasMotionEasing | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`INVALID_OUTPUT: ${path}: must be an object.`);
    return undefined;
  }
  if (!isValidCanvasMotionEasing(raw)) {
    errors.push(
      `INVALID_OUTPUT: ${path}: must be { type: "linear"|"easeIn"|"easeOut"|"easeInOut"|"hold"|"cubicBezier", bezier? }.`,
    );
    return undefined;
  }
  const out: CanvasMotionEasing = {
    type: raw.type as CanvasMotionEasing["type"],
    ...(raw.type === "cubicBezier" && Array.isArray(raw.bezier)
      ? {
          bezier: raw.bezier as readonly [number, number, number, number],
        }
      : {}),
  };
  return out;
}

function nextAutoLocalId(prefix: string, used: Set<string>): string {
  let index = 1;
  while (used.has(`${prefix}${index}`)) {
    index += 1;
  }
  return `${prefix}${index}`;
}

function resolveLocalOrExisting(
  rawId: string,
  localMap: ReadonlyMap<string, string>,
  existing: ReadonlySet<string>,
): string | null {
  const local = localMap.get(rawId);
  if (local !== undefined) {
    return local;
  }
  if (existing.has(rawId)) {
    return rawId;
  }
  return null;
}

/**
 * Normalizes, validates and deterministically prefixes generator output.
 *
 * @param output Raw generator output (`nodes`/`edges`/`strokes`/`tracks`).
 * @param options Source generator id and optional document reference context.
 * @returns Normalized output and structured errors.
 */
export function normalizeCanvasGeneratorOutput(
  output: unknown,
  options: CanvasGeneratorNormalizeOptions,
): CanvasGeneratorNormalizeResult {
  const errors: string[] = [];
  const pushError = (code: string, message: string): void => {
    errors.push(`${code}: ${message}`);
  };
  if (
    typeof options.sourceNodeId !== "string" ||
    !isValidCanvasId(options.sourceNodeId)
  ) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      errors: [
        diagnostic(
          "INVALID_CONTEXT",
          "sourceNodeId must be a valid Canvas id.",
          0,
          0,
        ),
      ],
    };
  }
  if (!isPlainRecord(output)) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      errors: [
        diagnostic(
          "INVALID_OUTPUT",
          "Generator output must be an object.",
          0,
          0,
        ),
      ],
    };
  }
  const allowedOutputKeys = new Set(["nodes", "edges", "strokes", "tracks"]);
  for (const key of Object.keys(output)) {
    if (!allowedOutputKeys.has(key)) {
      pushError(
        "INVALID_OUTPUT",
        `output.${key}: is not a supported generator output field.`,
      );
    }
  }
  const document = options.document;
  const existingNodeIds = new Set<string>(
    document?.nodes.map((node) => node.id) ?? [],
  );
  for (const id of options.existingNodeIds ?? []) {
    existingNodeIds.add(id);
  }
  const existingEdgeIds = new Set<string>(
    document?.edges.map((edge) => edge.id) ?? [],
  );
  const existingStrokeIds = new Set<string>(
    document?.strokes.map((stroke) => stroke.id) ?? [],
  );
  const existingTrackIds = new Set<string>(
    document?.timeline?.tracks.map((track) => track.id) ?? [],
  );
  const existingKeyframeIds = new Set<string>();
  const existingComposite = new Set<string>();
  if (document?.timeline !== undefined) {
    for (const track of document.timeline.tracks) {
      existingComposite.add(
        `${track.target.kind}\u0000${track.target.id ?? ""}\u0000${track.property}`,
      );
      for (const keyframe of track.keyframes) {
        existingKeyframeIds.add(keyframe.id);
      }
    }
  }
  const existingLayerIds = new Set<string>(
    document?.layers.map((layer) => layer.id) ?? [],
  );
  const rawNodes = output.nodes === undefined ? [] : output.nodes;
  const rawEdges = output.edges === undefined ? [] : output.edges;
  const rawStrokes = output.strokes === undefined ? [] : output.strokes;
  const rawTracks = output.tracks === undefined ? [] : output.tracks;
  if (!Array.isArray(rawNodes)) {
    pushError("INVALID_OUTPUT", "output.nodes: must be an array.");
  }
  if (!Array.isArray(rawEdges)) {
    pushError("INVALID_OUTPUT", "output.edges: must be an array.");
  }
  if (!Array.isArray(rawStrokes)) {
    pushError("INVALID_OUTPUT", "output.strokes: must be an array.");
  }
  if (!Array.isArray(rawTracks)) {
    pushError("INVALID_OUTPUT", "output.tracks: must be an array.");
  }
  if (
    !Array.isArray(rawNodes) ||
    !Array.isArray(rawEdges) ||
    !Array.isArray(rawStrokes) ||
    !Array.isArray(rawTracks)
  ) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      errors: errors.map((message) => {
        const separator = message.indexOf(": ");
        if (separator > 0) {
          return diagnostic(
            message.slice(0, separator),
            message.slice(separator + 2),
            0,
            0,
          );
        }
        return diagnostic("INVALID_OUTPUT", message, 0, 0);
      }),
    };
  }
  if (rawNodes.length > CANVAS_MOTION_LIMITS.maxOutputNodes) {
    pushError(
      "LIMIT_EXCEEDED",
      `output.nodes: exceeds ${CANVAS_MOTION_LIMITS.maxOutputNodes} nodes.`,
    );
  }
  if (rawEdges.length > CANVAS_MOTION_LIMITS.maxOutputEdges) {
    pushError(
      "LIMIT_EXCEEDED",
      `output.edges: exceeds ${CANVAS_MOTION_LIMITS.maxOutputEdges} edges.`,
    );
  }
  if (rawStrokes.length > CANVAS_MOTION_LIMITS.maxOutputStrokes) {
    pushError(
      "LIMIT_EXCEEDED",
      `output.strokes: exceeds ${CANVAS_MOTION_LIMITS.maxOutputStrokes} strokes.`,
    );
  }
  if (rawTracks.length > CANVAS_MOTION_LIMITS.maxOutputTracks) {
    pushError(
      "LIMIT_EXCEEDED",
      `output.tracks: exceeds ${CANVAS_MOTION_LIMITS.maxOutputTracks} tracks.`,
    );
  }
  const usedLocalIds = new Set<string>();
  const nodeLocalMap = new Map<string, string>();
  const edgeLocalMap = new Map<string, string>();
  const strokeLocalMap = new Map<string, string>();
  const allExistingElementIds = new Set<string>([
    ...existingNodeIds,
    ...existingEdgeIds,
    ...existingStrokeIds,
    ...existingTrackIds,
  ]);
  const claimLocalId = (
    rawId: unknown,
    kind: "node" | "edge" | "stroke" | "track",
    path: string,
  ): {
    readonly localId: string;
    readonly id: string;
    readonly auto: boolean;
  } => {
    const prefix =
      kind === "node"
        ? "n"
        : kind === "edge"
          ? "e"
          : kind === "stroke"
            ? "s"
            : "t";
    let localId: string;
    let prefixed = false;
    let auto = false;
    if (rawId === undefined) {
      localId = nextAutoLocalId(prefix, usedLocalIds);
      auto = true;
    } else if (typeof rawId === "string" && isValidCanvasId(rawId)) {
      localId = rawId;
      prefixed = isGeneratedPrefixedId(options.sourceNodeId, rawId);
    } else {
      pushError("INVALID_ID", `${path}.id: must be a valid local id.`);
      localId = nextAutoLocalId(prefix, usedLocalIds);
      auto = true;
    }
    if (usedLocalIds.has(localId)) {
      pushError("DUPLICATE_ID", `${path}.id: duplicate local id "${localId}".`);
    }
    usedLocalIds.add(localId);
    return {
      localId,
      id: prefixed
        ? localId
        : buildGeneratedCanvasId(options.sourceNodeId, localId),
      auto,
    };
  };

  const nodes: CanvasNode[] = [];
  for (let index = 0; index < rawNodes.length; index += 1) {
    const raw = rawNodes[index];
    const path = `output.nodes[${index}]`;
    if (!isPlainRecord(raw)) {
      pushError("INVALID_NODE", `${path}: must be an object.`);
      continue;
    }
    for (const key of Object.keys(raw)) {
      if (!NODE_OUTPUT_KEYS.has(key)) {
        pushError(
          "INVALID_NODE",
          `${path}.${key}: is not a supported node field.`,
        );
      }
    }
    const claimed = claimLocalId(raw.id, "node", path);
    const id = claimed.id;
    if (!nodeLocalMap.has(claimed.localId)) {
      nodeLocalMap.set(claimed.localId, id);
    }
    if (allExistingElementIds.has(id)) {
      pushError(
        "DUPLICATE_ID",
        `${path}.id: generated id "${id}" collides with an existing document id.`,
      );
    }
    allExistingElementIds.add(id);
    const typeRaw = raw.type === undefined ? "note" : raw.type;
    if (
      typeof typeRaw !== "string" ||
      !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(typeRaw)
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.type: must be a safe node type token.`,
      );
    }
    const type = typeof typeRaw === "string" ? typeRaw : "note";
    const typeVersionRaw = raw.typeVersion === undefined ? 1 : raw.typeVersion;
    if (
      typeof typeVersionRaw !== "number" ||
      !Number.isInteger(typeVersionRaw) ||
      typeVersionRaw < 1 ||
      typeVersionRaw > 100000
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.typeVersion: must be a positive integer.`,
      );
    }
    const positionRaw = isPlainRecord(raw.position) ? raw.position : null;
    const x = positionRaw?.x ?? raw.x;
    const y = positionRaw?.y ?? raw.y;
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      Math.abs(x) > CANVAS_LIMITS.maxCoordinate
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.position.x: must be a finite coordinate.`,
      );
    }
    if (
      typeof y !== "number" ||
      !Number.isFinite(y) ||
      Math.abs(y) > CANVAS_LIMITS.maxCoordinate
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.position.y: must be a finite coordinate.`,
      );
    }
    const sizeRaw = isPlainRecord(raw.size) ? raw.size : null;
    const defaults = defaultNodeSize(type);
    const width = sizeRaw?.width ?? raw.width ?? defaults.width;
    const height = sizeRaw?.height ?? raw.height ?? defaults.height;
    if (
      typeof width !== "number" ||
      !Number.isFinite(width) ||
      width <= 0 ||
      width > CANVAS_LIMITS.maxNodeSize
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.size.width: must be in (0, ${CANVAS_LIMITS.maxNodeSize}].`,
      );
    }
    if (
      typeof height !== "number" ||
      !Number.isFinite(height) ||
      height <= 0 ||
      height > CANVAS_LIMITS.maxNodeSize
    ) {
      pushError(
        "INVALID_NODE",
        `${path}.size.height: must be in (0, ${CANVAS_LIMITS.maxNodeSize}].`,
      );
    }
    const data: Record<string, unknown> = {};
    if (raw.data !== undefined) {
      if (!isPlainRecord(raw.data)) {
        pushError("INVALID_NODE", `${path}.data: must be an object.`);
      } else {
        const safe = sanitizeOutputJson(raw.data, `${path}.data`, errors);
        if (isPlainRecord(safe)) {
          Object.assign(data, safe);
        }
      }
    }
    if (raw.title !== undefined) {
      if (typeof raw.title !== "string") {
        pushError("INVALID_NODE", `${path}.title: must be a string.`);
      } else if (
        validateOutputSafeString(raw.title, `${path}.title`, errors, {
          maxChars: CANVAS_LIMITS.maxTitleChars,
          allowEmpty: true,
          allowNewlines: false,
        })
      ) {
        data.title = raw.title;
      }
    }
    if (raw.text !== undefined) {
      if (typeof raw.text !== "string") {
        pushError("INVALID_NODE", `${path}.text: must be a string.`);
      } else if (
        validateOutputSafeString(raw.text, `${path}.text`, errors, {
          maxChars: CANVAS_LIMITS.maxTextChars,
          allowEmpty: true,
          allowNewlines: true,
        })
      ) {
        data.text = raw.text;
      }
    }
    if (type === "note" && typeof data.text !== "string") {
      data.text = "";
    }
    if (type === "group" && typeof data.title !== "string") {
      data.title = "Group";
    }
    if (type === "generator") {
      const generatorErrors: string[] = [];
      validateCanvasGeneratorData(data, `${path}.data`, generatorErrors);
      for (const message of generatorErrors) {
        pushError("INVALID_NODE", message);
      }
    }
    const style = normalizeStyleOutput(raw.style, `${path}.style`, errors);
    let layerId: string | undefined;
    if (raw.layerId !== undefined) {
      if (typeof raw.layerId !== "string" || !isValidCanvasId(raw.layerId)) {
        pushError("INVALID_NODE", `${path}.layerId: must be a valid layer id.`);
      } else if (document !== undefined && !existingLayerIds.has(raw.layerId)) {
        pushError(
          "MISSING_REFERENCE",
          `${path}.layerId: references missing layer "${raw.layerId}".`,
        );
      } else {
        layerId = raw.layerId;
      }
    }
    let zIndex: number | undefined;
    if (raw.zIndex !== undefined) {
      if (
        typeof raw.zIndex !== "number" ||
        !Number.isInteger(raw.zIndex) ||
        raw.zIndex < -1_000_000 ||
        raw.zIndex > 1_000_000
      ) {
        pushError("INVALID_NODE", `${path}.zIndex: must be a bounded integer.`);
      } else {
        zIndex = raw.zIndex;
      }
    }
    if (
      typeof x === "number" &&
      typeof y === "number" &&
      typeof width === "number" &&
      typeof height === "number"
    ) {
      nodes.push({
        id,
        type,
        typeVersion: typeof typeVersionRaw === "number" ? typeVersionRaw : 1,
        position: { x, y },
        size: { width, height },
        ...(zIndex !== undefined ? { zIndex } : {}),
        ...(layerId !== undefined ? { layerId } : {}),
        data,
        ...(style !== undefined ? { style } : {}),
      });
    }
  }

  const registeredNodeIds = new Set<string>([
    ...existingNodeIds,
    ...nodeLocalMap.values(),
  ]);
  const documentNodeById = new Map<string, CanvasNode>(
    document?.nodes.map((node) => [node.id, node] as const) ?? [],
  );
  const nodesById = new Map<string, CanvasNode>([
    ...documentNodeById,
    ...nodes.map((node) => [node.id, node] as const),
  ]);

  const edges: CanvasEdge[] = [];
  for (let index = 0; index < rawEdges.length; index += 1) {
    const raw = rawEdges[index];
    const path = `output.edges[${index}]`;
    if (!isPlainRecord(raw)) {
      pushError("INVALID_EDGE", `${path}: must be an object.`);
      continue;
    }
    for (const key of Object.keys(raw)) {
      if (!EDGE_OUTPUT_KEYS.has(key)) {
        pushError(
          "INVALID_EDGE",
          `${path}.${key}: is not a supported edge field.`,
        );
      }
    }
    const claimed = claimLocalId(raw.id, "edge", path);
    const id = claimed.id;
    if (!edgeLocalMap.has(claimed.localId)) {
      edgeLocalMap.set(claimed.localId, id);
    }
    if (allExistingElementIds.has(id)) {
      pushError(
        "DUPLICATE_ID",
        `${path}.id: generated id "${id}" collides with an existing document id.`,
      );
    }
    allExistingElementIds.add(id);
    const typeVersionRaw = raw.typeVersion === undefined ? 1 : raw.typeVersion;
    if (
      typeof typeVersionRaw !== "number" ||
      !Number.isInteger(typeVersionRaw) ||
      typeVersionRaw < 1 ||
      typeVersionRaw > 100000
    ) {
      pushError(
        "INVALID_EDGE",
        `${path}.typeVersion: must be a positive integer.`,
      );
    }
    let source: string | null = null;
    let target: string | null = null;
    if (typeof raw.source !== "string" || !isValidCanvasId(raw.source)) {
      pushError("INVALID_EDGE", `${path}.source: must be a valid node id.`);
    } else {
      source = resolveLocalOrExisting(
        raw.source,
        nodeLocalMap,
        existingNodeIds,
      );
      if (source === null) {
        pushError(
          "MISSING_REFERENCE",
          `${path}.source: references missing node "${raw.source}".`,
        );
      }
    }
    if (typeof raw.target !== "string" || !isValidCanvasId(raw.target)) {
      pushError("INVALID_EDGE", `${path}.target: must be a valid node id.`);
    } else {
      target = resolveLocalOrExisting(
        raw.target,
        nodeLocalMap,
        existingNodeIds,
      );
      if (target === null) {
        pushError(
          "MISSING_REFERENCE",
          `${path}.target: references missing node "${raw.target}".`,
        );
      }
    }
    let sourcePort: string | undefined;
    let targetPort: string | undefined;
    if (raw.sourcePort !== undefined) {
      if (
        typeof raw.sourcePort !== "string" ||
        !isValidCanvasId(raw.sourcePort)
      ) {
        pushError(
          "INVALID_EDGE",
          `${path}.sourcePort: must be a valid port id.`,
        );
      } else {
        sourcePort = raw.sourcePort;
      }
    }
    if (raw.targetPort !== undefined) {
      if (
        typeof raw.targetPort !== "string" ||
        !isValidCanvasId(raw.targetPort)
      ) {
        pushError(
          "INVALID_EDGE",
          `${path}.targetPort: must be a valid port id.`,
        );
      } else {
        targetPort = raw.targetPort;
      }
    }
    if (
      source !== null &&
      target !== null &&
      registeredNodeIds.has(source) &&
      registeredNodeIds.has(target)
    ) {
      if (sourcePort !== undefined) {
        const sourceNode = nodesById.get(source);
        const port = sourceNode?.ports?.find((item) => item.id === sourcePort);
        if (port === undefined) {
          pushError(
            "INVALID_EDGE",
            `${path}.sourcePort: node has no declared port "${sourcePort}".`,
          );
        } else if (port.direction === "input") {
          pushError(
            "INVALID_EDGE",
            `${path}.sourcePort: must not target an input port.`,
          );
        }
      }
      if (targetPort !== undefined) {
        const targetNode = nodesById.get(target);
        const port = targetNode?.ports?.find((item) => item.id === targetPort);
        if (port === undefined) {
          pushError(
            "INVALID_EDGE",
            `${path}.targetPort: node has no declared port "${targetPort}".`,
          );
        } else if (port.direction === "output") {
          pushError(
            "INVALID_EDGE",
            `${path}.targetPort: must not target an output port.`,
          );
        }
      }
    }
    const typeRaw = raw.type === undefined ? "default" : raw.type;
    if (
      typeof typeRaw !== "string" ||
      !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(typeRaw)
    ) {
      pushError(
        "INVALID_EDGE",
        `${path}.type: must be a safe edge type token.`,
      );
    }
    let label: string | undefined;
    if (raw.label !== undefined) {
      if (typeof raw.label !== "string") {
        pushError("INVALID_EDGE", `${path}.label: must be a string.`);
      } else if (
        validateOutputSafeString(raw.label, `${path}.label`, errors, {
          maxChars: CANVAS_LIMITS.maxTitleChars,
          allowEmpty: true,
          allowNewlines: false,
        })
      ) {
        label = raw.label;
      }
    }
    let dataType: string | undefined;
    if (raw.dataType !== undefined) {
      if (
        typeof raw.dataType !== "string" ||
        !/^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(raw.dataType)
      ) {
        pushError("INVALID_EDGE", `${path}.dataType: must be a safe token.`);
      } else {
        dataType = raw.dataType;
      }
    }
    let layerId: string | undefined;
    if (raw.layerId !== undefined) {
      if (typeof raw.layerId !== "string" || !isValidCanvasId(raw.layerId)) {
        pushError("INVALID_EDGE", `${path}.layerId: must be a valid layer id.`);
      } else if (document !== undefined && !existingLayerIds.has(raw.layerId)) {
        pushError(
          "MISSING_REFERENCE",
          `${path}.layerId: references missing layer "${raw.layerId}".`,
        );
      } else {
        layerId = raw.layerId;
      }
    }
    const style = normalizeStyleOutput(raw.style, `${path}.style`, errors);
    if (source !== null && target !== null) {
      edges.push({
        id,
        typeVersion: typeof typeVersionRaw === "number" ? typeVersionRaw : 1,
        source,
        target,
        ...(sourcePort !== undefined ? { sourcePort } : {}),
        ...(targetPort !== undefined ? { targetPort } : {}),
        type: typeof typeRaw === "string" ? typeRaw : "default",
        ...(label !== undefined ? { label } : {}),
        ...(dataType !== undefined ? { dataType } : {}),
        ...(layerId !== undefined ? { layerId } : {}),
        ...(style !== undefined ? { style } : {}),
      });
    }
  }

  const defaultLayerId =
    document !== undefined
      ? existingLayerIds.has(CANVAS_DEFAULT_LAYER_IDS.default)
        ? CANVAS_DEFAULT_LAYER_IDS.default
        : (document.layers[0]?.id ?? CANVAS_DEFAULT_LAYER_IDS.default)
      : CANVAS_DEFAULT_LAYER_IDS.default;
  const strokes: CanvasStroke[] = [];
  for (let index = 0; index < rawStrokes.length; index += 1) {
    const raw = rawStrokes[index];
    const path = `output.strokes[${index}]`;
    if (!isPlainRecord(raw)) {
      pushError("INVALID_STROKE", `${path}: must be an object.`);
      continue;
    }
    for (const key of Object.keys(raw)) {
      if (!STROKE_OUTPUT_KEYS.has(key)) {
        pushError(
          "INVALID_STROKE",
          `${path}.${key}: is not a supported stroke field.`,
        );
      }
    }
    const claimed = claimLocalId(raw.id, "stroke", path);
    const id = claimed.id;
    if (!strokeLocalMap.has(claimed.localId)) {
      strokeLocalMap.set(claimed.localId, id);
    }
    if (allExistingElementIds.has(id)) {
      pushError(
        "DUPLICATE_ID",
        `${path}.id: generated id "${id}" collides with an existing document id.`,
      );
    }
    allExistingElementIds.add(id);
    const toolRaw = raw.tool === undefined ? "pen" : raw.tool;
    if (
      typeof toolRaw !== "string" ||
      !(CANVAS_STROKE_TOOLS as readonly string[]).includes(toolRaw)
    ) {
      pushError("INVALID_STROKE", `${path}.tool: must be pen or highlighter.`);
    }
    const tool = toolRaw === "highlighter" ? "highlighter" : "pen";
    if (!Array.isArray(raw.points) || raw.points.length === 0) {
      pushError("INVALID_STROKE", `${path}.points: must be a non-empty array.`);
    }
    if (
      Array.isArray(raw.points) &&
      raw.points.length > CANVAS_LIMITS.maxPointsPerStroke
    ) {
      pushError(
        "LIMIT_EXCEEDED",
        `${path}.points: exceeds ${CANVAS_LIMITS.maxPointsPerStroke} points.`,
      );
    }
    const points: CanvasStrokePoint[] = [];
    if (Array.isArray(raw.points)) {
      for (
        let pointIndex = 0;
        pointIndex < raw.points.length;
        pointIndex += 1
      ) {
        const point = raw.points[pointIndex];
        const pointPath = `${path}.points[${pointIndex}]`;
        if (!Array.isArray(point) || point.length < 2 || point.length > 3) {
          pushError(
            "INVALID_STROKE",
            `${pointPath}: must be [x, y] or [x, y, pressure].`,
          );
          continue;
        }
        const px = point[0];
        const py = point[1];
        if (
          typeof px !== "number" ||
          !Number.isFinite(px) ||
          Math.abs(px) > CANVAS_LIMITS.maxCoordinate ||
          typeof py !== "number" ||
          !Number.isFinite(py) ||
          Math.abs(py) > CANVAS_LIMITS.maxCoordinate
        ) {
          pushError(
            "INVALID_STROKE",
            `${pointPath}: coordinates are out of bounds.`,
          );
          continue;
        }
        if (point.length === 3 && point[2] !== undefined) {
          const pressure = point[2];
          if (
            typeof pressure !== "number" ||
            !Number.isFinite(pressure) ||
            pressure < 0 ||
            pressure > 1
          ) {
            pushError(
              "INVALID_STROKE",
              `${pointPath}: pressure must be in [0, 1].`,
            );
            continue;
          }
          points.push([px, py, pressure]);
          continue;
        }
        points.push([px, py]);
      }
    }
    const colorRaw = raw.color === undefined ? "#141820" : raw.color;
    if (typeof colorRaw !== "string" || !isValidCanvasColor(colorRaw)) {
      pushError(
        "INVALID_STROKE",
        `${path}.color: must be a safe allowlisted color.`,
      );
    }
    const widthRaw =
      raw.width === undefined ? (tool === "highlighter" ? 14 : 2) : raw.width;
    if (
      typeof widthRaw !== "number" ||
      !Number.isFinite(widthRaw) ||
      widthRaw < CANVAS_LIMITS.minStrokeWidth ||
      widthRaw > CANVAS_LIMITS.maxStrokeWidth
    ) {
      pushError("INVALID_STROKE", `${path}.width: is out of bounds.`);
    }
    const opacityRaw =
      raw.opacity === undefined
        ? tool === "highlighter"
          ? 0.35
          : 1
        : raw.opacity;
    if (
      typeof opacityRaw !== "number" ||
      !Number.isFinite(opacityRaw) ||
      opacityRaw < 0 ||
      opacityRaw > 1
    ) {
      pushError("INVALID_STROKE", `${path}.opacity: must be in [0, 1].`);
    }
    let layerId = defaultLayerId;
    if (raw.layerId !== undefined) {
      if (typeof raw.layerId !== "string" || !isValidCanvasId(raw.layerId)) {
        pushError(
          "INVALID_STROKE",
          `${path}.layerId: must be a valid layer id.`,
        );
      } else if (document !== undefined && !existingLayerIds.has(raw.layerId)) {
        pushError(
          "MISSING_REFERENCE",
          `${path}.layerId: references missing layer "${raw.layerId}".`,
        );
      } else {
        layerId = raw.layerId;
      }
    }
    if (
      points.length > 0 &&
      typeof colorRaw === "string" &&
      isValidCanvasColor(colorRaw) &&
      typeof widthRaw === "number" &&
      typeof opacityRaw === "number"
    ) {
      strokes.push({
        id,
        layerId,
        tool,
        points,
        color: colorRaw,
        width: widthRaw,
        opacity: opacityRaw,
      });
    }
  }

  const tracks: CanvasMotionTrack[] = [];
  const generatedKeyframeIds = new Set<string>();
  let totalKeyframes = 0;
  const rawTracksArray = rawTracks;
  const generatedComposites = new Set<string>();
  for (let index = 0; index < rawTracksArray.length; index += 1) {
    const raw = rawTracksArray[index];
    const path = `output.tracks[${index}]`;
    if (!isPlainRecord(raw)) {
      pushError("INVALID_TRACK", `${path}: must be an object.`);
      continue;
    }
    for (const key of Object.keys(raw)) {
      if (!TRACK_OUTPUT_KEYS.has(key)) {
        pushError(
          "INVALID_TRACK",
          `${path}.${key}: is not a supported track field.`,
        );
      }
    }
    const claimed = claimLocalId(raw.id, "track", path);
    const localId = claimed.localId;
    const id = claimed.id;
    if (allExistingElementIds.has(id)) {
      pushError(
        "DUPLICATE_ID",
        `${path}.id: generated track id "${id}" collides with an existing id.`,
      );
    }
    allExistingElementIds.add(id);
    let kindRaw: unknown;
    let targetRawId: unknown;
    if (isPlainRecord(raw.target)) {
      kindRaw = raw.target.kind;
      targetRawId = raw.target.id;
      for (const key of Object.keys(raw.target)) {
        if (key !== "kind" && key !== "id") {
          pushError(
            "INVALID_TRACK",
            `${path}.target.${key}: is not a supported target field.`,
          );
        }
      }
    } else {
      kindRaw = raw.targetKind;
      targetRawId = raw.target;
      if (raw.target !== undefined && !isPlainRecord(raw.target)) {
        // Flat target shape uses string node id, allowed only when targetKind present.
      }
    }
    if (
      typeof kindRaw !== "string" ||
      !["node", "edge", "stroke", "layer", "camera"].includes(kindRaw)
    ) {
      pushError(
        "INVALID_TRACK",
        `${path}.target: kind must be node, edge, stroke, layer or camera.`,
      );
      continue;
    }
    const kind = kindRaw as CanvasMotionTargetKind;
    const property = raw.property;
    if (
      typeof property !== "string" ||
      !isMotionPropertyNameForKind(kind, property)
    ) {
      pushError(
        "INVALID_TRACK",
        `${path}.property: is not animatable for ${kind}.`,
      );
      continue;
    }
    const motionProperty = property as CanvasMotionTrack["property"];
    let target: CanvasMotionTarget;
    if (kind === "camera") {
      if (
        targetRawId !== undefined &&
        targetRawId !== null &&
        targetRawId !== ""
      ) {
        pushError(
          "INVALID_TRACK",
          `${path}.target.id: must not be set for camera.`,
        );
      }
      target = { kind: "camera" };
    } else {
      let resolvedTarget: string | null;
      if (typeof targetRawId !== "string" || !isValidCanvasId(targetRawId)) {
        pushError(
          "INVALID_TRACK",
          `${path}.target.id: must be a valid target id.`,
        );
        continue;
      }
      if (kind === "node") {
        resolvedTarget = resolveLocalOrExisting(
          targetRawId,
          nodeLocalMap,
          existingNodeIds,
        );
      } else if (kind === "edge") {
        resolvedTarget = resolveLocalOrExisting(
          targetRawId,
          edgeLocalMap,
          existingEdgeIds,
        );
      } else if (kind === "stroke") {
        resolvedTarget = resolveLocalOrExisting(
          targetRawId,
          strokeLocalMap,
          existingStrokeIds,
        );
      } else {
        resolvedTarget = existingLayerIds.has(targetRawId) ? targetRawId : null;
      }
      if (resolvedTarget === null) {
        // Layers may be referenced by existing doc; re-check document layer ids.
        if (
          kind === "layer" &&
          document?.layers.some((layer) => layer.id === targetRawId)
        ) {
          resolvedTarget = targetRawId;
        } else {
          pushError(
            "MISSING_REFERENCE",
            `${path}.target.id: references missing ${kind} "${targetRawId}".`,
          );
          continue;
        }
      }
      target = { kind, id: resolvedTarget };
    }
    const composite = `${target.kind}\u0000${target.id ?? ""}\u0000${motionProperty}`;
    if (
      existingComposite.has(composite) ||
      generatedComposites.has(composite)
    ) {
      pushError(
        "DUPLICATE_TRACK",
        `${path}: duplicates animation track for ${target.kind} "${target.id ?? "camera"}" property "${motionProperty}".`,
      );
    }
    generatedComposites.add(composite);
    if (!Array.isArray(raw.keyframes) || raw.keyframes.length === 0) {
      pushError(
        "INVALID_TRACK",
        `${path}.keyframes: must be a non-empty array.`,
      );
      continue;
    }
    if (raw.keyframes.length > CANVAS_MOTION_LIMITS.maxKeyframesPerTrack) {
      pushError(
        "LIMIT_EXCEEDED",
        `${path}.keyframes: exceeds ${CANVAS_MOTION_LIMITS.maxKeyframesPerTrack} keyframes.`,
      );
    }
    totalKeyframes += raw.keyframes.length;
    if (totalKeyframes > CANVAS_MOTION_LIMITS.maxOutputKeyframes) {
      pushError(
        "LIMIT_EXCEEDED",
        `output.tracks: exceeds ${CANVAS_MOTION_LIMITS.maxOutputKeyframes} total keyframes.`,
      );
    }
    const durationLimit =
      document?.timeline !== undefined
        ? document.timeline.durationMs
        : CANVAS_MOTION_LIMITS.maxDurationMs;
    const keyframes: CanvasMotionKeyframe[] = [];
    let previousTime: number | undefined;
    for (let kfIndex = 0; kfIndex < raw.keyframes.length; kfIndex += 1) {
      const kfRaw = raw.keyframes[kfIndex];
      const kfPath = `${path}.keyframes[${kfIndex}]`;
      if (!isPlainRecord(kfRaw)) {
        pushError("INVALID_KEYFRAME", `${kfPath}: must be an object.`);
        continue;
      }
      for (const key of Object.keys(kfRaw)) {
        if (!KEYFRAME_OUTPUT_KEYS.has(key)) {
          pushError(
            "INVALID_KEYFRAME",
            `${kfPath}.${key}: is not a supported keyframe field.`,
          );
        }
      }
      let keyframeLocalId: string;
      if (kfRaw.id === undefined) {
        keyframeLocalId = `${localId ?? "t"}:k${kfIndex + 1}`;
      } else if (typeof kfRaw.id === "string" && isValidCanvasId(kfRaw.id)) {
        keyframeLocalId = kfRaw.id;
      } else {
        pushError(
          "INVALID_KEYFRAME",
          `${kfPath}.id: must be a valid local keyframe id.`,
        );
        keyframeLocalId = `${localId ?? "t"}:k${kfIndex + 1}`;
      }
      const keyframeId =
        kfRaw.id !== undefined &&
        typeof kfRaw.id === "string" &&
        isGeneratedPrefixedId(options.sourceNodeId, kfRaw.id)
          ? kfRaw.id
          : buildGeneratedCanvasId(
              options.sourceNodeId,
              kfRaw.id === undefined
                ? `${localId}:k${kfIndex + 1}`
                : keyframeLocalId,
            );
      if (
        existingKeyframeIds.has(keyframeId) ||
        generatedKeyframeIds.has(keyframeId)
      ) {
        pushError(
          "DUPLICATE_ID",
          `${kfPath}.id: duplicate keyframe id "${keyframeId}".`,
        );
      }
      generatedKeyframeIds.add(keyframeId);
      const timeMs = kfRaw.timeMs;
      if (
        typeof timeMs !== "number" ||
        !Number.isFinite(timeMs) ||
        timeMs < 0 ||
        timeMs > durationLimit
      ) {
        pushError(
          "INVALID_KEYFRAME",
          `${kfPath}.timeMs: must be within [0, ${durationLimit}].`,
        );
        continue;
      }
      if (previousTime !== undefined && timeMs <= previousTime) {
        pushError(
          "INVALID_KEYFRAME",
          `${kfPath}.timeMs: keyframes must be sorted strictly ascending.`,
        );
      }
      previousTime = timeMs;
      const value = kfRaw.value;
      if (
        (typeof value !== "number" || !Number.isFinite(value)) &&
        typeof value !== "string" &&
        typeof value !== "boolean"
      ) {
        pushError(
          "INVALID_KEYFRAME",
          `${kfPath}.value: must be a number, safe color or boolean.`,
        );
        continue;
      }
      if (!isValidCanvasMotionPropertyValue(kind, motionProperty, value)) {
        pushError(
          "INVALID_KEYFRAME",
          `${kfPath}.value: is not valid for ${kind} property "${motionProperty}".`,
        );
        continue;
      }
      const easing = normalizeEasingOutput(
        kfRaw.easing,
        `${kfPath}.easing`,
        errors,
      );
      keyframes.push({
        id: keyframeId,
        timeMs,
        value: value as CanvasMotionValue,
        ...(easing !== undefined ? { easing } : {}),
      });
    }
    let extensions: CanvasMotionTrack["extensions"];
    if (raw.extensions !== undefined) {
      if (!isPlainRecord(raw.extensions)) {
        pushError("INVALID_TRACK", `${path}.extensions: must be an object.`);
      } else {
        const safeExtensions = sanitizeOutputJson(
          raw.extensions,
          `${path}.extensions`,
          errors,
        );
        if (isPlainRecord(safeExtensions)) {
          extensions = safeExtensions as CanvasMotionTrack["extensions"];
        }
      }
    }
    tracks.push({
      id,
      target,
      property: motionProperty,
      keyframes,
      ...(extensions !== undefined ? { extensions } : {}),
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      errors: errors.map((entry) => {
        const separator = entry.indexOf(": ");
        if (separator > 0) {
          return diagnostic(
            entry.slice(0, separator),
            entry.slice(separator + 2),
            0,
            0,
          );
        }
        return diagnostic("INVALID_OUTPUT", entry, 0, 0);
      }),
    };
  }
  const normalized: CanvasGeneratorOutput = {
    nodes,
    edges,
    strokes,
    tracks,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(normalized)).length;
  if (bytes > CANVAS_MOTION_LIMITS.maxOutputBytes) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      errors: [
        diagnostic(
          "LIMIT_EXCEEDED",
          `Generator output exceeds ${CANVAS_MOTION_LIMITS.maxOutputBytes} bytes.`,
          0,
          0,
        ),
      ],
    };
  }
  return { ok: true, output: normalized, errors: [] };
}

/**
 * Executes a bounded generator DSL program deterministically.
 *
 * @param source Generator DSL program source.
 * @param context Deterministic frame/time/seed context.
 * @param options Optional lowered execution limits.
 * @returns Normalized output, diagnostics and usage counters.
 */
export function executeCanvasGeneratorProgram(
  source: string,
  context: CanvasGeneratorContext,
  options: CanvasGeneratorExecutionOptions = {},
): CanvasGeneratorExecutionResult {
  let statements: readonly ScriptStatement[];
  try {
    statements = parseScriptProgramInternal(
      source,
      GENERATOR_PROGRAM_OPTIONS,
    ).statements;
  } catch (error: unknown) {
    const out =
      error instanceof ScriptSyntaxError
        ? diagnostic(error.code, error.message, error.line, error.column)
        : diagnostic(
            "SYNTAX_ERROR",
            error instanceof Error
              ? error.message
              : "Invalid generator program.",
            1,
            1,
          );
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      diagnostics: [out],
      usage: usageDefault(),
    };
  }
  if (
    typeof context.sourceNodeId !== "string" ||
    !isValidCanvasId(context.sourceNodeId)
  ) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      diagnostics: [
        diagnostic(
          "INVALID_CONTEXT",
          "sourceNodeId must be a valid Canvas id.",
          1,
          1,
        ),
      ],
      usage: usageDefault(),
    };
  }
  for (const key of ["timeMs", "frame", "fps", "durationMs", "seed"] as const) {
    const value = context[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return {
        ok: false,
        output: emptyGeneratorOutput(),
        diagnostics: [
          diagnostic(
            "INVALID_CONTEXT",
            `Context field "${key}" must be a finite number.`,
            1,
            1,
          ),
        ],
        usage: usageDefault(),
      };
    }
  }
  const interpreter = new GeneratorInterpreter(statements, context, options);
  try {
    interpreter.execute();
  } catch (error: unknown) {
    const out =
      error instanceof ScriptRuntimeError
        ? diagnostic(error.code, error.message, error.line, error.column)
        : diagnostic(
            "RUNTIME_ERROR",
            error instanceof Error
              ? error.message
              : "Generator execution failed.",
            1,
            1,
          );
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      diagnostics: [out],
      usage: interpreter.getUsage(),
    };
  }
  const raw = interpreter.getRawOutput();
  const normalized = normalizeCanvasGeneratorOutput(
    {
      nodes: raw.nodes,
      edges: raw.edges,
      strokes: raw.strokes,
      tracks: raw.tracks,
    },
    {
      sourceNodeId: context.sourceNodeId,
      ...(context.existingNodeIds !== undefined
        ? { existingNodeIds: context.existingNodeIds }
        : {}),
    },
  );
  if (!normalized.ok) {
    return {
      ok: false,
      output: emptyGeneratorOutput(),
      diagnostics: normalized.errors,
      usage: interpreter.getUsage(),
    };
  }
  return {
    ok: true,
    output: normalized.output,
    diagnostics: [],
    usage: interpreter.getUsage(),
  };
}

function isGeneratedBySource(
  extensions: Readonly<Record<string, unknown>> | undefined,
  sourceNodeId: string,
): boolean {
  if (!isPlainRecord(extensions)) {
    return false;
  }
  const raw = extensions["kveria.generated"];
  return isPlainRecord(raw) && raw.generatorNodeId === sourceNodeId;
}

function documentWithoutOwnGeneratedOutputs(
  document: CanvasDocument,
  sourceNodeId: string,
): CanvasDocument {
  const removedNodeIds = new Set<string>(
    document.nodes
      .filter(
        (node) =>
          node.id !== sourceNodeId &&
          isGeneratedBySource(node.extensions, sourceNodeId),
      )
      .map((node) => node.id),
  );
  const removedEdgeIds = new Set<string>(
    document.edges
      .filter((edge) => isGeneratedBySource(edge.extensions, sourceNodeId))
      .map((edge) => edge.id),
  );
  const removedStrokeIds = new Set<string>(
    document.strokes
      .filter((stroke) => isGeneratedBySource(stroke.extensions, sourceNodeId))
      .map((stroke) => stroke.id),
  );
  const nodes = document.nodes
    .filter((node) => !removedNodeIds.has(node.id))
    .map((node) =>
      node.parentId !== undefined && removedNodeIds.has(node.parentId)
        ? (() => {
            const { parentId: _removedParent, ...rest } = node;
            return rest as CanvasNode;
          })()
        : node,
    );
  const edges = document.edges.filter(
    (edge) =>
      !removedEdgeIds.has(edge.id) &&
      !removedNodeIds.has(edge.source) &&
      !removedNodeIds.has(edge.target),
  );
  const strokes = document.strokes.filter((stroke) => {
    if (removedStrokeIds.has(stroke.id)) {
      return false;
    }
    if (stroke.target === undefined) {
      return true;
    }
    if (stroke.target.kind === "node") {
      return !removedNodeIds.has(stroke.target.id);
    }
    if (stroke.target.kind === "edge") {
      return !removedEdgeIds.has(stroke.target.id);
    }
    return true;
  });
  let timeline: CanvasTimeline | undefined = document.timeline;
  if (timeline !== undefined) {
    const tracks = timeline.tracks.filter((track) => {
      if (isGeneratedBySource(track.extensions, sourceNodeId)) {
        return false;
      }
      if (track.target.id === undefined) {
        return true;
      }
      if (track.target.kind === "node") {
        return !removedNodeIds.has(track.target.id);
      }
      if (track.target.kind === "edge") {
        return !removedEdgeIds.has(track.target.id);
      }
      if (track.target.kind === "stroke") {
        return !removedStrokeIds.has(track.target.id);
      }
      return true;
    });
    if (tracks.length !== timeline.tracks.length) {
      timeline = { ...timeline, tracks };
    }
  }
  return {
    ...document,
    nodes,
    edges,
    strokes,
    ...(timeline !== undefined ? { timeline } : {}),
  };
}

function effectiveSeed(data: CanvasGeneratorData): number {
  return typeof data.seed === "number" && Number.isFinite(data.seed)
    ? data.seed
    : 1;
}

/**
 * Runs a persisted generator node once (DSL or plugin output) and returns a
 * deterministic `generator/bake` command.
 *
 * @param document Valid `.kvcanvas` document containing the generator node.
 * @param sourceNodeId Generator node id.
 * @param options Optional time and plugin output payload.
 * @returns Command result and execution metadata.
 */
export function runCanvasGeneratorNode(
  document: CanvasDocument,
  sourceNodeId: string,
  options: CanvasGeneratorNodeRunOptions = {},
): CanvasGeneratorNodeRunResult {
  const validated = assertValidCanvasDocument(document);
  const timeline: CanvasTimeline | undefined = validated.timeline;
  const fps = timeline?.fps ?? 30;
  const durationMs = timeline?.durationMs ?? 0;
  const rawTime = options.timeMs;
  const timeMs =
    typeof rawTime === "number" && Number.isFinite(rawTime)
      ? Math.min(durationMs, Math.max(0, rawTime))
      : 0;
  const frame = Math.floor((timeMs * fps) / 1000 + 1e-9);
  const node = validated.nodes.find((item) => item.id === sourceNodeId);
  const defaultEngine: "dsl" | "plugin" =
    node?.data.engine === "plugin" ? "plugin" : "dsl";
  const defaultMode: "live" | "bake" =
    node?.data.mode === "bake" ? "bake" : "live";
  const seed =
    node !== undefined &&
    (node.data.engine === "dsl" || node.data.engine === "plugin")
      ? effectiveSeed(node.data as unknown as CanvasGeneratorData)
      : 1;
  if (node === undefined) {
    return {
      ok: false,
      execution: {
        sourceNodeId,
        engine: defaultEngine,
        mode: defaultMode,
        timeMs,
        frame,
        fps,
        durationMs,
        seed,
        diagnostics: [
          diagnostic(
            "MISSING_REFERENCE",
            `Generator node "${sourceNodeId}" does not exist.`,
            0,
            0,
          ),
        ],
        usage: usageDefault(),
      },
    };
  }
  if (node.type !== "generator") {
    return {
      ok: false,
      execution: {
        sourceNodeId,
        engine: defaultEngine,
        mode: defaultMode,
        timeMs,
        frame,
        fps,
        durationMs,
        seed,
        diagnostics: [
          diagnostic(
            "INVALID_NODE",
            `Node "${sourceNodeId}" is not a built-in generator node.`,
            0,
            0,
          ),
        ],
        usage: usageDefault(),
      },
    };
  }
  const data = node.data as unknown as CanvasGeneratorData;
  const engine = data.engine;
  const mode = data.mode;
  const seedValue = effectiveSeed(data);
  const baseDocument = documentWithoutOwnGeneratedOutputs(
    validated,
    sourceNodeId,
  );
  if (engine === "dsl") {
    const result = executeCanvasGeneratorProgram(data.program ?? "", {
      sourceNodeId,
      timeMs,
      frame,
      fps,
      durationMs,
      seed: seedValue,
      existingNodeIds: baseDocument.nodes.map((item) => item.id),
    });
    const execution: CanvasGeneratorNodeRunExecution = {
      sourceNodeId,
      engine,
      mode,
      timeMs,
      frame,
      fps,
      durationMs,
      seed: seedValue,
      diagnostics: result.diagnostics,
      usage: result.usage,
    };
    if (!result.ok) {
      return { ok: false, execution };
    }
    return {
      ok: true,
      command: {
        type: "generator/bake",
        sourceNodeId,
        output: result.output,
        provenance: {
          engine,
          seed: seedValue,
          timeMs,
          frame,
        },
      },
      execution,
    };
  }
  if (options.pluginOutput === undefined) {
    return {
      ok: false,
      execution: {
        sourceNodeId,
        engine,
        mode,
        timeMs,
        frame,
        fps,
        durationMs,
        seed: seedValue,
        diagnostics: [
          diagnostic(
            "PLUGIN_OUTPUT_MISSING",
            `Plugin generator node "${sourceNodeId}" requires a plugin output payload.`,
            0,
            0,
          ),
        ],
        usage: usageDefault(),
      },
    };
  }
  const normalized = normalizeCanvasGeneratorOutput(options.pluginOutput, {
    sourceNodeId,
    document: baseDocument,
  });
  const execution: CanvasGeneratorNodeRunExecution = {
    sourceNodeId,
    engine,
    mode,
    timeMs,
    frame,
    fps,
    durationMs,
    seed: seedValue,
    diagnostics: normalized.errors,
    usage: usageDefault(),
  };
  if (!normalized.ok) {
    return { ok: false, execution };
  }
  return {
    ok: true,
    command: {
      type: "generator/bake",
      sourceNodeId,
      output: normalized.output,
      provenance: {
        engine,
        seed: seedValue,
        timeMs,
        frame,
      },
    },
    execution,
  };
}
