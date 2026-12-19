/**
 * Bounded, browser-safe generator DSL (`kveria-motion-dsl` v1).
 *
 * Pure TypeScript lexer/parser/interpreter with deterministic seeded PRNG,
 * no `eval`/`new Function`, no host globals and strict step/depth/loop/output
 * budgets. Emitted Canvas elements are normalized through
 * {@link normalizeCanvasGeneratorOutput} and prefixed deterministically with
 * the source generator node id.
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

/** Canonical generator DSL language identifier. */
export const CANVAS_MOTION_DSL_LANGUAGE = "kveria-motion-dsl" as const;

/** Canonical generator DSL language version. */
export const CANVAS_MOTION_DSL_VERSION = 1 as const;

/** Maximum characters in a DSL string or concatenated string value. */
const MAX_DSL_STRING_CHARS = CANVAS_LIMITS.maxTextChars;

/** Maximum entries in DSL arrays/objects before hitting the bound. */
const MAX_DSL_COLLECTION_ENTRIES = CANVAS_LIMITS.maxJsonEntries;

/** Maximum builtin/call arguments accepted per call. */
const MAX_CALL_ARGUMENTS = 64;

const FORBIDDEN_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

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

interface SourceLocation {
  readonly line: number;
  readonly column: number;
}

type TokenType =
  "number" | "string" | "identifier" | "keyword" | "punct" | "eof";

interface Token {
  readonly type: TokenType;
  readonly value: string;
  readonly numberValue?: number;
  readonly stringValue?: string;
  readonly line: number;
  readonly column: number;
}

const KEYWORDS: ReadonlySet<string> = new Set([
  "let",
  "const",
  "if",
  "else",
  "for",
  "while",
  "return",
  "fn",
  "break",
  "continue",
  "true",
  "false",
  "null",
]);

const BUILTIN_NAMES: ReadonlySet<string> = new Set([
  "abs",
  "min",
  "max",
  "floor",
  "ceil",
  "round",
  "sqrt",
  "pow",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "hypot",
  "clamp",
  "lerp",
  "mapRange",
  "smoothstep",
  "step",
  "sign",
  "mod",
  "fract",
  "random",
  "randomSeed",
  "noise1",
  "rgba",
  "hsl",
  "hex",
  "toString",
  "length",
]);

const PREDECLARED_NAMES: ReadonlySet<string> = new Set([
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

const RESERVED_NAMES: ReadonlySet<string> = new Set([
  ...PREDECLARED_NAMES,
  ...BUILTIN_NAMES,
  "emit",
]);

const MULTI_CHAR_PUNCT: readonly string[] = [
  "===",
  "!==",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "+=",
  "-=",
  "*=",
  "/=",
];

const SINGLE_CHAR_PUNCT: ReadonlySet<string> = new Set([
  "=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "!",
  "?",
  ":",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ",",
  ";",
  ".",
]);

const ASSIGNMENT_OPERATORS: ReadonlySet<string> = new Set([
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
]);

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

class DslSyntaxError extends Error {
  readonly code: string;
  readonly line: number;
  readonly column: number;

  constructor(code: string, message: string, line: number, column: number) {
    super(message);
    this.name = "DslSyntaxError";
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

class DslRuntimeError extends Error {
  readonly code: string;
  readonly line: number;
  readonly column: number;

  constructor(code: string, message: string, line: number, column: number) {
    super(message);
    this.name = "DslRuntimeError";
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

function diagnostic(
  code: string,
  message: string,
  line: number,
  column: number,
): CanvasGeneratorDiagnostic {
  return { code, message, line, column };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

interface LexResult {
  readonly tokens: readonly Token[];
}

function lexProgram(source: string): LexResult {
  if (typeof source !== "string") {
    throw new DslSyntaxError(
      "INVALID_PROGRAM",
      "Generator program source must be a string.",
      1,
      1,
    );
  }
  if (source.length > CANVAS_MOTION_LIMITS.maxProgramChars) {
    throw new DslSyntaxError(
      "LIMIT_EXCEEDED",
      `Generator program exceeds ${CANVAS_MOTION_LIMITS.maxProgramChars} characters.`,
      1,
      1,
    );
  }
  const input = source.replace(/\r\n?/g, "\n");
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  let column = 1;

  const current = (): string => input[index] ?? "";
  const peek = (offset: number): string => input[index + offset] ?? "";
  const advance = (): string => {
    const char = input[index] ?? "";
    index += 1;
    if (char === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return char;
  };
  const isDigit = (char: string): boolean => char >= "0" && char <= "9";
  const isIdentifierStart = (char: string): boolean =>
    (char >= "A" && char <= "Z") ||
    (char >= "a" && char <= "z") ||
    char === "_";
  const isIdentifierPart = (char: string): boolean =>
    isIdentifierStart(char) || isDigit(char);

  while (index < input.length) {
    const char = current();
    if (
      char === " " ||
      char === "\t" ||
      char === "\n" ||
      char === "\f" ||
      char === "\u000b"
    ) {
      advance();
      continue;
    }
    if (char === "/" && peek(1) === "/") {
      while (index < input.length && current() !== "\n") {
        advance();
      }
      continue;
    }
    if (char === "/" && peek(1) === "*") {
      const startLine = line;
      const startColumn = column;
      advance();
      advance();
      let closed = false;
      while (index < input.length) {
        if (current() === "*" && peek(1) === "/") {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        throw new DslSyntaxError(
          "UNTERMINATED_COMMENT",
          "Unterminated block comment.",
          startLine,
          startColumn,
        );
      }
      continue;
    }
    const tokenLine = line;
    const tokenColumn = column;
    if (isDigit(char) || (char === "." && isDigit(peek(1)))) {
      let text = "";
      while (isDigit(current())) {
        text += advance();
      }
      if (current() === ".") {
        text += advance();
        while (isDigit(current())) {
          text += advance();
        }
      }
      if (current() === "e" || current() === "E") {
        let exponent = advance();
        if (current() === "+" || current() === "-") {
          exponent += advance();
        }
        if (!isDigit(current())) {
          throw new DslSyntaxError(
            "INVALID_NUMBER",
            "Malformed numeric exponent.",
            tokenLine,
            tokenColumn,
          );
        }
        while (isDigit(current())) {
          exponent += advance();
        }
        text += exponent;
      }
      if (isIdentifierPart(current())) {
        throw new DslSyntaxError(
          "INVALID_NUMBER",
          "Invalid numeric literal suffix.",
          tokenLine,
          tokenColumn,
        );
      }
      const numberValue = Number(text);
      if (!Number.isFinite(numberValue)) {
        throw new DslSyntaxError(
          "INVALID_NUMBER",
          "Numeric literal must be finite.",
          tokenLine,
          tokenColumn,
        );
      }
      tokens.push({
        type: "number",
        value: text,
        numberValue,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = advance();
      let value = "";
      let closed = false;
      while (index < input.length) {
        const next = advance();
        if (next === quote) {
          closed = true;
          break;
        }
        if (next === "\n") {
          throw new DslSyntaxError(
            "UNTERMINATED_STRING",
            "String literal must close on the same line.",
            tokenLine,
            tokenColumn,
          );
        }
        if (next === "\\") {
          const escaped = advance();
          if (escaped === "n") {
            value += "\n";
          } else if (escaped === "r") {
            value += "\r";
          } else if (escaped === "t") {
            value += "\t";
          } else if (escaped === "\\") {
            value += "\\";
          } else if (escaped === '"') {
            value += '"';
          } else if (escaped === "'") {
            value += "'";
          } else if (escaped === "u") {
            let hex = "";
            for (let count = 0; count < 4; count += 1) {
              const digit = advance();
              if (!/[0-9a-fA-F]/.test(digit)) {
                throw new DslSyntaxError(
                  "INVALID_ESCAPE",
                  "Invalid Unicode escape sequence.",
                  line,
                  column,
                );
              }
              hex += digit;
            }
            const code = Number.parseInt(hex, 16);
            if (
              code < 0x20 &&
              code !== 0x09 &&
              code !== 0x0a &&
              code !== 0x0d
            ) {
              throw new DslSyntaxError(
                "UNSAFE_VALUE",
                "String escape must not produce control characters.",
                line,
                column,
              );
            }
            value += String.fromCharCode(code);
          } else {
            throw new DslSyntaxError(
              "INVALID_ESCAPE",
              `Unsupported escape sequence "\\${escaped}".`,
              line,
              column,
            );
          }
          if (value.length > MAX_DSL_STRING_CHARS) {
            throw new DslSyntaxError(
              "LIMIT_EXCEEDED",
              `String literal exceeds ${MAX_DSL_STRING_CHARS} characters.`,
              tokenLine,
              tokenColumn,
            );
          }
          continue;
        }
        if (next.charCodeAt(0) < 0x20 && next !== "\t") {
          throw new DslSyntaxError(
            "UNSAFE_VALUE",
            "String literal must not contain control characters.",
            tokenLine,
            tokenColumn,
          );
        }
        value += next;
        if (value.length > MAX_DSL_STRING_CHARS) {
          throw new DslSyntaxError(
            "LIMIT_EXCEEDED",
            `String literal exceeds ${MAX_DSL_STRING_CHARS} characters.`,
            tokenLine,
            tokenColumn,
          );
        }
      }
      if (!closed) {
        throw new DslSyntaxError(
          "UNTERMINATED_STRING",
          "Unterminated string literal.",
          tokenLine,
          tokenColumn,
        );
      }
      tokens.push({
        type: "string",
        value,
        stringValue: value,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }
    if (isIdentifierStart(char)) {
      let name = "";
      while (isIdentifierPart(current())) {
        name += advance();
      }
      if (name.length > 128) {
        throw new DslSyntaxError(
          "LIMIT_EXCEEDED",
          "Identifier exceeds maximum length.",
          tokenLine,
          tokenColumn,
        );
      }
      if (FORBIDDEN_PROPERTY_KEYS.has(name)) {
        throw new DslSyntaxError(
          "FORBIDDEN_KEY",
          `Identifier "${name}" is forbidden.`,
          tokenLine,
          tokenColumn,
        );
      }
      tokens.push({
        type: KEYWORDS.has(name) ? "keyword" : "identifier",
        value: name,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }
    let matchedPunct: string | undefined;
    for (const candidate of MULTI_CHAR_PUNCT) {
      if (input.startsWith(candidate, index)) {
        matchedPunct = candidate;
        break;
      }
    }
    if (matchedPunct !== undefined) {
      for (let count = 0; count < matchedPunct.length; count += 1) {
        advance();
      }
      tokens.push({
        type: "punct",
        value: matchedPunct,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }
    if (SINGLE_CHAR_PUNCT.has(char)) {
      advance();
      tokens.push({
        type: "punct",
        value: char,
        line: tokenLine,
        column: tokenColumn,
      });
      continue;
    }
    throw new DslSyntaxError(
      "UNEXPECTED_CHARACTER",
      `Unexpected character "${char}".`,
      tokenLine,
      tokenColumn,
    );
  }
  tokens.push({ type: "eof", value: "", line, column });
  return { tokens };
}

type AssignableExpression =
  | {
      readonly kind: "identifier";
      readonly name: string;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "member";
      readonly object: Expression;
      readonly property: string;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "index";
      readonly object: Expression;
      readonly index: Expression;
      readonly loc: SourceLocation;
    };

type Expression =
  | {
      readonly kind: "number";
      readonly value: number;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "string";
      readonly value: string;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "boolean";
      readonly value: boolean;
      readonly loc: SourceLocation;
    }
  | { readonly kind: "null"; readonly loc: SourceLocation }
  | {
      readonly kind: "identifier";
      readonly name: string;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "array";
      readonly elements: readonly Expression[];
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "object";
      readonly entries: readonly {
        readonly key: string;
        readonly value: Expression;
        readonly loc: SourceLocation;
      }[];
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "unary";
      readonly op: "-" | "+" | "!";
      readonly operand: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "binary";
      readonly op: string;
      readonly left: Expression;
      readonly right: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "logical";
      readonly op: "&&" | "||";
      readonly left: Expression;
      readonly right: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "conditional";
      readonly test: Expression;
      readonly consequent: Expression;
      readonly alternate: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "member";
      readonly object: Expression;
      readonly property: string;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "index";
      readonly object: Expression;
      readonly index: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "call";
      readonly callee: Expression;
      readonly args: readonly Expression[];
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "assignment";
      readonly op: "=" | "+=" | "-=" | "*=" | "/=";
      readonly target: AssignableExpression;
      readonly value: Expression;
      readonly loc: SourceLocation;
    };

type Statement =
  | { readonly kind: "empty"; readonly loc: SourceLocation }
  | {
      readonly kind: "block";
      readonly body: readonly Statement[];
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "variable";
      readonly declarationKind: "let" | "const";
      readonly declarations: readonly {
        readonly name: string;
        readonly init: Expression | null;
        readonly loc: SourceLocation;
      }[];
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "expression";
      readonly expression: Expression;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "if";
      readonly test: Expression;
      readonly consequent: Statement;
      readonly alternate: Statement | null;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "for";
      readonly init: Statement | null;
      readonly test: Expression | null;
      readonly update: Expression | null;
      readonly body: Statement;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "while";
      readonly test: Expression;
      readonly body: Statement;
      readonly loc: SourceLocation;
    }
  | {
      readonly kind: "return";
      readonly value: Expression | null;
      readonly loc: SourceLocation;
    }
  | { readonly kind: "break"; readonly loc: SourceLocation }
  | { readonly kind: "continue"; readonly loc: SourceLocation }
  | {
      readonly kind: "function";
      readonly name: string;
      readonly params: readonly string[];
      readonly body: Statement;
      readonly loc: SourceLocation;
    };

class Parser {
  private readonly tokens: readonly Token[];
  private index = 0;
  private expressionDepth = 0;
  private statementDepth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  parseProgram(): readonly Statement[] {
    const statements: Statement[] = [];
    while (this.peek().type !== "eof") {
      statements.push(this.parseStatement());
    }
    return statements;
  }

  private peek(offset = 0): Token {
    return (
      this.tokens[Math.min(this.index + offset, this.tokens.length - 1)] ?? {
        type: "eof",
        value: "",
        line: 1,
        column: 1,
      }
    );
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)] ?? this.peek();
  }

  private advance(): Token {
    const token = this.peek();
    if (token.type !== "eof") {
      this.index += 1;
    }
    return token;
  }

  private error(
    code: string,
    message: string,
    token: Token = this.peek(),
  ): never {
    throw new DslSyntaxError(code, message, token.line, token.column);
  }

  private isPunct(value: string): boolean {
    const token = this.peek();
    return token.type === "punct" && token.value === value;
  }

  private matchPunct(value: string): boolean {
    if (this.isPunct(value)) {
      this.advance();
      return true;
    }
    return false;
  }

  private expectPunct(value: string): Token {
    if (!this.isPunct(value)) {
      this.error(
        "UNEXPECTED_TOKEN",
        `Expected "${value}" but found "${this.peek().value || "end of input"}".`,
      );
    }
    return this.advance();
  }

  private isKeyword(value: string): boolean {
    const token = this.peek();
    return token.type === "keyword" && token.value === value;
  }

  private matchKeyword(value: string): boolean {
    if (this.isKeyword(value)) {
      this.advance();
      return true;
    }
    return false;
  }

  private expectIdentifier(role = "identifier"): Token {
    const token = this.peek();
    if (token.type !== "identifier") {
      this.error(
        "UNEXPECTED_TOKEN",
        `Expected ${role} but found "${token.value || "end of input"}".`,
      );
    }
    return this.advance();
  }

  private assertDeclarableName(token: Token): void {
    if (RESERVED_NAMES.has(token.value)) {
      this.error(
        "RESERVED_IDENTIFIER",
        `Identifier "${token.value}" is reserved.`,
        token,
      );
    }
    if (FORBIDDEN_PROPERTY_KEYS.has(token.value)) {
      this.error(
        "FORBIDDEN_KEY",
        `Identifier "${token.value}" is forbidden.`,
        token,
      );
    }
  }

  private finishStatement(): void {
    if (this.matchPunct(";")) {
      while (this.matchPunct(";")) {
        // Consume redundant semicolons.
      }
      return;
    }
    const next = this.peek();
    if (
      next.type === "eof" ||
      (next.type === "punct" && next.value === "}") ||
      next.line > this.previous().line
    ) {
      return;
    }
    this.error("UNEXPECTED_TOKEN", 'Expected ";" after statement.');
  }

  private withStatementDepth<T>(fn: () => T, loc: SourceLocation): T {
    this.statementDepth += 1;
    if (this.statementDepth > CANVAS_MOTION_LIMITS.maxDepth) {
      throw new DslSyntaxError(
        "LIMIT_EXCEEDED",
        `Statement nesting exceeds ${CANVAS_MOTION_LIMITS.maxDepth}.`,
        loc.line,
        loc.column,
      );
    }
    try {
      return fn();
    } finally {
      this.statementDepth -= 1;
    }
  }

  private parseStatement(): Statement {
    const token = this.peek();
    const loc: SourceLocation = { line: token.line, column: token.column };
    return this.withStatementDepth(() => {
      if (this.matchPunct(";")) {
        return { kind: "empty", loc };
      }
      if (this.isKeyword("let") || this.isKeyword("const")) {
        const declaration = this.parseVariableDeclaration(true);
        return declaration;
      }
      if (this.matchKeyword("if")) {
        this.expectPunct("(");
        const test = this.parseExpression();
        this.expectPunct(")");
        const consequent = this.parseStatement();
        const alternate = this.matchKeyword("else")
          ? this.parseStatement()
          : null;
        return { kind: "if", test, consequent, alternate, loc };
      }
      if (this.matchKeyword("for")) {
        this.expectPunct("(");
        let init: Statement | null = null;
        if (!this.isPunct(";")) {
          if (this.isKeyword("let") || this.isKeyword("const")) {
            init = this.parseVariableDeclaration(false);
          } else {
            const expression = this.parseExpression();
            init = { kind: "expression", expression, loc };
          }
        }
        this.expectPunct(";");
        let test: Expression | null = null;
        if (!this.isPunct(";")) {
          test = this.parseExpression();
        }
        this.expectPunct(";");
        let update: Expression | null = null;
        if (!this.isPunct(")")) {
          update = this.parseExpression();
        }
        this.expectPunct(")");
        const body = this.parseStatement();
        return { kind: "for", init, test, update, body, loc };
      }
      if (this.matchKeyword("while")) {
        this.expectPunct("(");
        const test = this.parseExpression();
        this.expectPunct(")");
        const body = this.parseStatement();
        return { kind: "while", test, body, loc };
      }
      if (this.matchKeyword("return")) {
        const tokenAfterReturn = this.peek();
        let value: Expression | null = null;
        if (
          !this.isPunct(";") &&
          !(
            tokenAfterReturn.type === "punct" && tokenAfterReturn.value === "}"
          ) &&
          tokenAfterReturn.type !== "eof" &&
          tokenAfterReturn.line <= this.previous().line
        ) {
          value = this.parseExpression();
        }
        this.finishStatement();
        return { kind: "return", value, loc };
      }
      if (this.matchKeyword("break")) {
        this.finishStatement();
        return { kind: "break", loc };
      }
      if (this.matchKeyword("continue")) {
        this.finishStatement();
        return { kind: "continue", loc };
      }
      if (this.matchKeyword("fn")) {
        const nameToken = this.expectIdentifier("function name");
        this.assertDeclarableName(nameToken);
        this.expectPunct("(");
        const params: string[] = [];
        const seen = new Set<string>();
        if (!this.isPunct(")")) {
          for (;;) {
            const param = this.expectIdentifier("parameter name");
            this.assertDeclarableName(param);
            if (seen.has(param.value)) {
              this.error(
                "DUPLICATE_PARAMETER",
                `Duplicate parameter "${param.value}".`,
                param,
              );
            }
            seen.add(param.value);
            params.push(param.value);
            if (!this.matchPunct(",")) {
              break;
            }
            if (this.isPunct(")")) {
              break;
            }
          }
        }
        this.expectPunct(")");
        if (!this.isPunct("{")) {
          this.error("UNEXPECTED_TOKEN", 'Expected "{" for function body.');
        }
        const body = this.parseBlock();
        return { kind: "function", name: nameToken.value, params, body, loc };
      }
      if (this.isPunct("{")) {
        const block = this.parseBlock();
        return block;
      }
      const expression = this.parseExpression();
      this.finishStatement();
      return { kind: "expression", expression, loc };
    }, loc);
  }

  private parseBlock(): Statement {
    const open = this.expectPunct("{");
    const loc: SourceLocation = { line: open.line, column: open.column };
    const body: Statement[] = [];
    while (!this.isPunct("}")) {
      if (this.peek().type === "eof") {
        this.error("UNEXPECTED_EOF", 'Unterminated block; expected "}".');
      }
      body.push(this.parseStatement());
    }
    this.expectPunct("}");
    return { kind: "block", body, loc };
  }

  private parseVariableDeclaration(expectTerminator: boolean): Statement {
    const keyword = this.advance();
    const declarationKind: "let" | "const" =
      keyword.value === "const" ? "const" : "let";
    const loc: SourceLocation = { line: keyword.line, column: keyword.column };
    const declarations: {
      readonly name: string;
      readonly init: Expression | null;
      readonly loc: SourceLocation;
    }[] = [];
    for (;;) {
      const nameToken = this.expectIdentifier("variable name");
      this.assertDeclarableName(nameToken);
      let init: Expression | null = null;
      if (this.matchPunct("=")) {
        init = this.parseExpression();
      } else if (declarationKind === "const") {
        this.error(
          "UNEXPECTED_TOKEN",
          `const declaration "${nameToken.value}" requires an initializer.`,
          nameToken,
        );
      }
      declarations.push({
        name: nameToken.value,
        init,
        loc: { line: nameToken.line, column: nameToken.column },
      });
      if (!this.matchPunct(",")) {
        break;
      }
    }
    if (expectTerminator) {
      this.finishStatement();
    }
    return { kind: "variable", declarationKind, declarations, loc };
  }

  private parseExpression(): Expression {
    const token = this.peek();
    const loc: SourceLocation = { line: token.line, column: token.column };
    this.expressionDepth += 1;
    if (this.expressionDepth > CANVAS_MOTION_LIMITS.maxDepth) {
      throw new DslSyntaxError(
        "LIMIT_EXCEEDED",
        `Expression nesting exceeds ${CANVAS_MOTION_LIMITS.maxDepth}.`,
        loc.line,
        loc.column,
      );
    }
    try {
      return this.parseAssignment();
    } finally {
      this.expressionDepth -= 1;
    }
  }

  private parseAssignment(): Expression {
    const left = this.parseConditional();
    const token = this.peek();
    if (token.type === "punct" && ASSIGNMENT_OPERATORS.has(token.value)) {
      if (
        left.kind !== "identifier" &&
        left.kind !== "member" &&
        left.kind !== "index"
      ) {
        this.error(
          "INVALID_ASSIGNMENT",
          "Assignment target must be a variable or property.",
          token,
        );
      }
      this.advance();
      const value = this.parseAssignment();
      return {
        kind: "assignment",
        op: token.value as "=" | "+=" | "-=" | "*=" | "/=",
        target: left as AssignableExpression,
        value,
        loc: left.loc,
      };
    }
    return left;
  }

  private parseConditional(): Expression {
    const test = this.parseLogicalOr();
    if (!this.matchPunct("?")) {
      return test;
    }
    const consequent = this.parseExpression();
    this.expectPunct(":");
    const alternate = this.parseExpression();
    return {
      kind: "conditional",
      test,
      consequent,
      alternate,
      loc: test.loc,
    };
  }

  private parseLogicalOr(): Expression {
    let left = this.parseLogicalAnd();
    while (this.isPunct("||")) {
      const operator = this.advance();
      const right = this.parseLogicalAnd();
      left = {
        kind: "logical",
        op: "||",
        left,
        right,
        loc: { line: operator.line, column: operator.column },
      };
    }
    return left;
  }

  private parseLogicalAnd(): Expression {
    let left = this.parseEquality();
    while (this.isPunct("&&")) {
      const operator = this.advance();
      const right = this.parseEquality();
      left = {
        kind: "logical",
        op: "&&",
        left,
        right,
        loc: { line: operator.line, column: operator.column },
      };
    }
    return left;
  }

  private parseEquality(): Expression {
    let left = this.parseRelational();
    for (;;) {
      const token = this.peek();
      if (
        token.type === "punct" &&
        (token.value === "==" ||
          token.value === "!=" ||
          token.value === "===" ||
          token.value === "!==")
      ) {
        this.advance();
        const op =
          token.value === "==="
            ? "=="
            : token.value === "!=="
              ? "!="
              : token.value;
        const right = this.parseRelational();
        left = {
          kind: "binary",
          op,
          left,
          right,
          loc: { line: token.line, column: token.column },
        };
        continue;
      }
      break;
    }
    return left;
  }

  private parseRelational(): Expression {
    let left = this.parseAdditive();
    for (;;) {
      const token = this.peek();
      if (
        token.type === "punct" &&
        (token.value === "<" ||
          token.value === "<=" ||
          token.value === ">" ||
          token.value === ">=")
      ) {
        this.advance();
        const right = this.parseAdditive();
        left = {
          kind: "binary",
          op: token.value,
          left,
          right,
          loc: { line: token.line, column: token.column },
        };
        continue;
      }
      break;
    }
    return left;
  }

  private parseAdditive(): Expression {
    let left = this.parseMultiplicative();
    for (;;) {
      const token = this.peek();
      if (
        token.type === "punct" &&
        (token.value === "+" || token.value === "-")
      ) {
        this.advance();
        const right = this.parseMultiplicative();
        left = {
          kind: "binary",
          op: token.value,
          left,
          right,
          loc: { line: token.line, column: token.column },
        };
        continue;
      }
      break;
    }
    return left;
  }

  private parseMultiplicative(): Expression {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (
        token.type === "punct" &&
        (token.value === "*" || token.value === "/" || token.value === "%")
      ) {
        this.advance();
        const right = this.parseUnary();
        left = {
          kind: "binary",
          op: token.value,
          left,
          right,
          loc: { line: token.line, column: token.column },
        };
        continue;
      }
      break;
    }
    return left;
  }

  private parseUnary(): Expression {
    const token = this.peek();
    if (
      token.type === "punct" &&
      (token.value === "-" || token.value === "+" || token.value === "!")
    ) {
      this.advance();
      const operand = this.parseUnary();
      return {
        kind: "unary",
        op: token.value as "-" | "+" | "!",
        operand,
        loc: { line: token.line, column: token.column },
      };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expression {
    let expression = this.parsePrimary();
    for (;;) {
      if (this.matchPunct(".")) {
        const propertyToken = this.expectIdentifier("property name");
        if (FORBIDDEN_PROPERTY_KEYS.has(propertyToken.value)) {
          this.error(
            "FORBIDDEN_KEY",
            `Property "${propertyToken.value}" is forbidden.`,
            propertyToken,
          );
        }
        expression = {
          kind: "member",
          object: expression,
          property: propertyToken.value,
          loc: expression.loc,
        };
        continue;
      }
      if (this.matchPunct("[")) {
        const index = this.parseExpression();
        this.expectPunct("]");
        expression = {
          kind: "index",
          object: expression,
          index,
          loc: expression.loc,
        };
        continue;
      }
      if (this.matchPunct("(")) {
        const args: Expression[] = [];
        if (!this.isPunct(")")) {
          for (;;) {
            args.push(this.parseExpression());
            if (!this.matchPunct(",")) {
              break;
            }
            if (this.isPunct(")")) {
              break;
            }
          }
        }
        this.expectPunct(")");
        expression = {
          kind: "call",
          callee: expression,
          args,
          loc: expression.loc,
        };
        continue;
      }
      break;
    }
    return expression;
  }

  private parsePrimary(): Expression {
    const token = this.peek();
    const loc: SourceLocation = { line: token.line, column: token.column };
    if (token.type === "number") {
      this.advance();
      return { kind: "number", value: token.numberValue ?? 0, loc };
    }
    if (token.type === "string") {
      this.advance();
      return { kind: "string", value: token.stringValue ?? "", loc };
    }
    if (token.type === "keyword") {
      if (token.value === "true" || token.value === "false") {
        this.advance();
        return { kind: "boolean", value: token.value === "true", loc };
      }
      if (token.value === "null") {
        this.advance();
        return { kind: "null", loc };
      }
      this.error(
        "UNEXPECTED_TOKEN",
        `Unexpected keyword "${token.value}" in expression.`,
        token,
      );
    }
    if (token.type === "identifier") {
      this.advance();
      return { kind: "identifier", name: token.value, loc };
    }
    if (this.matchPunct("(")) {
      const expression = this.parseExpression();
      this.expectPunct(")");
      return expression;
    }
    if (this.matchPunct("[")) {
      const elements: Expression[] = [];
      if (!this.isPunct("]")) {
        for (;;) {
          elements.push(this.parseExpression());
          if (!this.matchPunct(",")) {
            break;
          }
          if (this.isPunct("]")) {
            break;
          }
        }
      }
      this.expectPunct("]");
      if (elements.length > MAX_DSL_COLLECTION_ENTRIES) {
        this.error(
          "LIMIT_EXCEEDED",
          `Array literal exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
          token,
        );
      }
      return { kind: "array", elements, loc };
    }
    if (this.matchPunct("{")) {
      const entries: {
        readonly key: string;
        readonly value: Expression;
        readonly loc: SourceLocation;
      }[] = [];
      const seenKeys = new Set<string>();
      if (!this.isPunct("}")) {
        for (;;) {
          const keyToken = this.peek();
          let key: string;
          if (keyToken.type === "identifier") {
            this.advance();
            key = keyToken.value;
          } else if (keyToken.type === "string") {
            this.advance();
            key = keyToken.stringValue ?? "";
          } else {
            this.error(
              "UNEXPECTED_TOKEN",
              "Expected identifier or string key in object literal.",
              keyToken,
            );
          }
          if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
            this.error(
              "FORBIDDEN_KEY",
              `Object literal key "${key}" is forbidden.`,
              keyToken,
            );
          }
          if (seenKeys.has(key)) {
            this.error(
              "DUPLICATE_KEY",
              `Duplicate object literal key "${key}".`,
              keyToken,
            );
          }
          seenKeys.add(key);
          this.expectPunct(":");
          const value = this.parseExpression();
          entries.push({
            key,
            value,
            loc: { line: keyToken.line, column: keyToken.column },
          });
          if (!this.matchPunct(",")) {
            break;
          }
          if (this.isPunct("}")) {
            break;
          }
        }
      }
      this.expectPunct("}");
      if (entries.length > MAX_DSL_COLLECTION_ENTRIES) {
        this.error(
          "LIMIT_EXCEEDED",
          `Object literal exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
          token,
        );
      }
      return { kind: "object", entries, loc };
    }
    this.error(
      "UNEXPECTED_TOKEN",
      `Unexpected token "${token.value || "end of input"}" in expression.`,
      token,
    );
  }
}

interface ParsedProgram {
  readonly statements: readonly Statement[];
}

function parseProgramInternal(source: string): ParsedProgram {
  const { tokens } = lexProgram(source);
  const parser = new Parser(tokens);
  const statements = parser.parseProgram();
  return { statements };
}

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
    parseProgramInternal(source);
    return { ok: true, diagnostics: [] };
  } catch (error: unknown) {
    if (error instanceof DslSyntaxError) {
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

type DslValue =
  number | string | boolean | null | DslValue[] | { [key: string]: DslValue };

interface Binding {
  value: DslValue;
  readonly constant: boolean;
}

class Environment {
  private readonly variables = new Map<string, Binding>();
  private readonly parent: Environment | null;

  constructor(parent: Environment | null = null) {
    this.parent = parent;
  }

  declare(name: string, value: DslValue, constant: boolean): void {
    this.variables.set(name, { value, constant });
  }

  hasOwn(name: string): boolean {
    return this.variables.has(name);
  }

  get(name: string): DslValue | undefined {
    const own = this.variables.get(name);
    if (own !== undefined) {
      return own.value;
    }
    return this.parent?.get(name);
  }

  set(name: string, value: DslValue): "ok" | "missing" | "constant" {
    const own = this.variables.get(name);
    if (own !== undefined) {
      if (own.constant) {
        return "constant";
      }
      own.value = value;
      return "ok";
    }
    if (this.parent !== null) {
      return this.parent.set(name, value);
    }
    return "missing";
  }
}

interface ControlSignal {
  readonly kind: "normal" | "break" | "continue" | "return";
  readonly value?: DslValue;
}

const NORMAL_SIGNAL: ControlSignal = { kind: "normal" };

function isDslObject(value: DslValue): value is { [key: string]: DslValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTruthy(value: DslValue): boolean {
  if (value === null || value === false) {
    return false;
  }
  if (typeof value === "number") {
    return value !== 0 && !Number.isNaN(value);
  }
  if (typeof value === "string") {
    return value.length > 0;
  }
  return true;
}

function areValuesEqual(left: DslValue, right: DslValue): boolean {
  if (left === right) {
    return true;
  }
  if (
    typeof left === "number" &&
    typeof right === "number" &&
    Number.isNaN(left) &&
    Number.isNaN(right)
  ) {
    return true;
  }
  return false;
}

function mixNumberToUint32(value: number, salt: number): number {
  const truncated = Number.isFinite(value) ? Math.trunc(value) : 0;
  const low = truncated >>> 0;
  const high = Math.floor(truncated / 4294967296) >>> 0;
  const saltUint = Math.trunc(salt) >>> 0;
  let hash = low ^ Math.imul(high ^ saltUint, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

function unitHash(value: number, salt: number): number {
  return mixNumberToUint32(value, salt) / 4294967296;
}

function formatAlpha(alpha: number): string {
  return String(Number(alpha.toFixed(3)));
}

function channelToHex(channel: number): string {
  return Math.max(0, Math.min(255, Math.round(channel)))
    .toString(16)
    .padStart(2, "0");
}

function hslToRgb(
  hue: number,
  saturation: number,
  lightness: number,
): readonly [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 360;
  const s = saturation / 100;
  const l = lightness / 100;
  if (s === 0) {
    const channel = Math.round(l * 255);
    return [channel, channel, channel];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToChannel = (tRaw: number): number => {
    let t = tRaw;
    if (t < 0) {
      t += 1;
    }
    if (t > 1) {
      t -= 1;
    }
    if (t < 1 / 6) {
      return p + (q - p) * 6 * t;
    }
    if (t < 1 / 2) {
      return q;
    }
    if (t < 2 / 3) {
      return p + (q - p) * (2 / 3 - t) * 6;
    }
    return p;
  };
  return [
    Math.round(hueToChannel(h + 1 / 3) * 255),
    Math.round(hueToChannel(h) * 255),
    Math.round(hueToChannel(h - 1 / 3) * 255),
  ];
}

function assertFiniteResult(value: number, message: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(message);
  }
  return value;
}

function ensureStringLength(value: string): string {
  if (value.length > MAX_DSL_STRING_CHARS) {
    throw new Error(
      `String result exceeds ${MAX_DSL_STRING_CHARS} characters.`,
    );
  }
  return value;
}

function containsUnsafeMarkup(value: string): boolean {
  return (
    /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i.test(value) ||
    /javascript\s*:/i.test(value) ||
    /vbscript\s*:/i.test(value) ||
    /data\s*:\s*text\/html/i.test(value)
  );
}

class Interpreter {
  private readonly statements: readonly Statement[];
  private readonly context: CanvasGeneratorContext;
  private readonly maxSteps: number;
  private readonly maxLoopIterations: number;
  private readonly maxDepth: number;
  private readonly globalEnv = new Environment(null);
  private readonly functions = new Map<
    string,
    { readonly params: readonly string[]; readonly body: Statement }
  >();
  private steps = 0;
  private operations = 0;
  private iterations = 0;
  private callDepth = 0;
  private loopDepth = 0;
  private randomState: number;
  private readonly rawNodes: Record<string, unknown>[] = [];
  private readonly rawEdges: Record<string, unknown>[] = [];
  private readonly rawStrokes: Record<string, unknown>[] = [];
  private readonly rawTracks: Record<string, unknown>[] = [];
  private emittedKeyframeCount = 0;

  constructor(
    statements: readonly Statement[],
    context: CanvasGeneratorContext,
    options: CanvasGeneratorExecutionOptions,
  ) {
    this.statements = statements;
    this.context = context;
    this.maxSteps = clampLimit(options.maxSteps, CANVAS_MOTION_LIMITS.maxSteps);
    this.maxLoopIterations = clampLimit(
      options.maxLoopIterations,
      CANVAS_MOTION_LIMITS.maxLoopIterations,
    );
    this.maxDepth = clampLimit(options.maxDepth, CANVAS_MOTION_LIMITS.maxDepth);
    this.randomState = mixNumberToUint32(context.seed, 0x1234567);
    this.globalEnv.declare("timeMs", context.timeMs, true);
    this.globalEnv.declare("timeSec", context.timeMs / 1000, true);
    this.globalEnv.declare("frame", context.frame, true);
    this.globalEnv.declare("fps", context.fps, true);
    this.globalEnv.declare("durationMs", context.durationMs, true);
    this.globalEnv.declare("durationSec", context.durationMs / 1000, true);
    this.globalEnv.declare("seed", context.seed, true);
    this.globalEnv.declare("PI", Math.PI, true);
    this.globalEnv.declare("TAU", Math.PI * 2, true);
  }

  getUsage(): CanvasGeneratorUsage {
    return {
      steps: this.steps,
      operations: this.operations,
      iterations: this.iterations,
    };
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

  execute(): void {
    for (const statement of this.statements) {
      if (statement.kind === "function") {
        this.registerFunction(
          statement.name,
          statement.params,
          statement.body,
          statement.loc,
        );
      }
    }
    for (const statement of this.statements) {
      const signal = this.execStatement(statement, this.globalEnv);
      if (signal.kind === "return") {
        throw new DslRuntimeError(
          "INVALID_RETURN",
          "return statement is only valid inside a function.",
          statement.loc.line,
          statement.loc.column,
        );
      }
      if (signal.kind === "break" || signal.kind === "continue") {
        throw new DslRuntimeError(
          "INVALID_LOOP_CONTROL",
          `${signal.kind} statement is only valid inside a loop.`,
          statement.loc.line,
          statement.loc.column,
        );
      }
    }
  }

  private registerFunction(
    name: string,
    params: readonly string[],
    body: Statement,
    loc: SourceLocation,
  ): void {
    if (this.functions.has(name)) {
      throw new DslRuntimeError(
        "DUPLICATE_FUNCTION",
        `Function "${name}" is already declared.`,
        loc.line,
        loc.column,
      );
    }
    this.functions.set(name, { params, body });
  }

  private tick(loc: SourceLocation): void {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new DslRuntimeError(
        "LIMIT_EXCEEDED",
        `Execution exceeds ${this.maxSteps} steps.`,
        loc.line,
        loc.column,
      );
    }
  }

  private recordIteration(loc: SourceLocation): void {
    this.iterations += 1;
    if (this.iterations > this.maxLoopIterations) {
      throw new DslRuntimeError(
        "LIMIT_EXCEEDED",
        `Loop iterations exceed ${this.maxLoopIterations}.`,
        loc.line,
        loc.column,
      );
    }
  }

  private runtimeError(
    code: string,
    message: string,
    loc: SourceLocation,
  ): DslRuntimeError {
    return new DslRuntimeError(code, message, loc.line, loc.column);
  }

  private execStatement(statement: Statement, env: Environment): ControlSignal {
    this.tick(statement.loc);
    switch (statement.kind) {
      case "empty":
        return NORMAL_SIGNAL;
      case "block": {
        const blockEnv = new Environment(env);
        for (const child of statement.body) {
          const signal = this.execStatement(child, blockEnv);
          if (signal.kind !== "normal") {
            return signal;
          }
        }
        return NORMAL_SIGNAL;
      }
      case "variable": {
        for (const declaration of statement.declarations) {
          if (RESERVED_NAMES.has(declaration.name)) {
            throw this.runtimeError(
              "RESERVED_IDENTIFIER",
              `Identifier "${declaration.name}" is reserved.`,
              declaration.loc,
            );
          }
          if (FORBIDDEN_PROPERTY_KEYS.has(declaration.name)) {
            throw this.runtimeError(
              "FORBIDDEN_KEY",
              `Identifier "${declaration.name}" is forbidden.`,
              declaration.loc,
            );
          }
          if (
            env.hasOwn(declaration.name) ||
            this.functions.has(declaration.name)
          ) {
            throw this.runtimeError(
              "DUPLICATE_BINDING",
              `Identifier "${declaration.name}" is already declared in this scope.`,
              declaration.loc,
            );
          }
          const value =
            declaration.init === null
              ? null
              : this.evalExpression(declaration.init, env);
          env.declare(
            declaration.name,
            value,
            statement.declarationKind === "const",
          );
        }
        return NORMAL_SIGNAL;
      }
      case "expression":
        this.evalExpression(statement.expression, env);
        return NORMAL_SIGNAL;
      case "if": {
        const truthy = isTruthy(this.evalExpression(statement.test, env));
        if (truthy) {
          return this.execStatement(statement.consequent, env);
        }
        if (statement.alternate !== null) {
          return this.execStatement(statement.alternate, env);
        }
        return NORMAL_SIGNAL;
      }
      case "for": {
        const loopEnv = new Environment(env);
        if (statement.init !== null) {
          const initSignal = this.execStatement(statement.init, loopEnv);
          if (initSignal.kind !== "normal") {
            return initSignal;
          }
        }
        this.loopDepth += 1;
        try {
          for (;;) {
            if (
              statement.test !== null &&
              !isTruthy(this.evalExpression(statement.test, loopEnv))
            ) {
              break;
            }
            this.recordIteration(statement.loc);
            const signal = this.execStatement(statement.body, loopEnv);
            if (signal.kind === "break") {
              break;
            }
            if (signal.kind === "return") {
              return signal;
            }
            if (statement.update !== null) {
              this.evalExpression(statement.update, loopEnv);
            }
          }
        } finally {
          this.loopDepth -= 1;
        }
        return NORMAL_SIGNAL;
      }
      case "while": {
        this.loopDepth += 1;
        try {
          for (;;) {
            if (!isTruthy(this.evalExpression(statement.test, env))) {
              break;
            }
            this.recordIteration(statement.loc);
            const signal = this.execStatement(statement.body, env);
            if (signal.kind === "break") {
              break;
            }
            if (signal.kind === "return") {
              return signal;
            }
          }
        } finally {
          this.loopDepth -= 1;
        }
        return NORMAL_SIGNAL;
      }
      case "return": {
        if (this.callDepth === 0) {
          throw this.runtimeError(
            "INVALID_RETURN",
            "return statement is only valid inside a function.",
            statement.loc,
          );
        }
        const value =
          statement.value === null
            ? null
            : this.evalExpression(statement.value, env);
        return { kind: "return", value };
      }
      case "break": {
        if (this.loopDepth === 0) {
          throw this.runtimeError(
            "INVALID_LOOP_CONTROL",
            "break statement is only valid inside a loop.",
            statement.loc,
          );
        }
        return { kind: "break" };
      }
      case "continue": {
        if (this.loopDepth === 0) {
          throw this.runtimeError(
            "INVALID_LOOP_CONTROL",
            "continue statement is only valid inside a loop.",
            statement.loc,
          );
        }
        return { kind: "continue" };
      }
      case "function": {
        if (!this.functions.has(statement.name)) {
          this.registerFunction(
            statement.name,
            statement.params,
            statement.body,
            statement.loc,
          );
        }
        return NORMAL_SIGNAL;
      }
      default: {
        const exhaustive: never = statement;
        throw this.runtimeError(
          "INVALID_STATEMENT",
          `Unsupported statement ${String(exhaustive)}.`,
          { line: 1, column: 1 },
        );
      }
    }
  }

  private evalExpression(expression: Expression, env: Environment): DslValue {
    this.tick(expression.loc);
    this.operations += 1;
    switch (expression.kind) {
      case "number":
        return expression.value;
      case "string":
        return expression.value;
      case "boolean":
        return expression.value;
      case "null":
        return null;
      case "identifier": {
        if (expression.name === "emit") {
          throw this.runtimeError(
            "INVALID_REFERENCE",
            "emit is only accessible through emit.node/edge/stroke/track calls.",
            expression.loc,
          );
        }
        const resolved = env.get(expression.name);
        if (resolved !== undefined) {
          return resolved;
        }
        throw this.runtimeError(
          "UNKNOWN_IDENTIFIER",
          `Unknown identifier "${expression.name}".`,
          expression.loc,
        );
      }
      case "array": {
        if (expression.elements.length > MAX_DSL_COLLECTION_ENTRIES) {
          throw this.runtimeError(
            "LIMIT_EXCEEDED",
            `Array exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
            expression.loc,
          );
        }
        const values: DslValue[] = [];
        for (const element of expression.elements) {
          values.push(this.evalExpression(element, env));
        }
        return values;
      }
      case "object": {
        if (expression.entries.length > MAX_DSL_COLLECTION_ENTRIES) {
          throw this.runtimeError(
            "LIMIT_EXCEEDED",
            `Object exceeds ${MAX_DSL_COLLECTION_ENTRIES} entries.`,
            expression.loc,
          );
        }
        const object: { [key: string]: DslValue } = Object.create(null) as {
          [key: string]: DslValue;
        };
        for (const entry of expression.entries) {
          if (FORBIDDEN_PROPERTY_KEYS.has(entry.key)) {
            throw this.runtimeError(
              "FORBIDDEN_KEY",
              `Object key "${entry.key}" is forbidden.`,
              entry.loc,
            );
          }
          object[entry.key] = this.evalExpression(entry.value, env);
        }
        return object;
      }
      case "unary": {
        const operand = this.evalExpression(expression.operand, env);
        if (expression.op === "!") {
          return !isTruthy(operand);
        }
        if (typeof operand !== "number" || !Number.isFinite(operand)) {
          throw this.runtimeError(
            "TYPE_ERROR",
            `Unary "${expression.op}" expects a number.`,
            expression.loc,
          );
        }
        return expression.op === "-" ? (operand === 0 ? 0 : -operand) : operand;
      }
      case "binary": {
        const left = this.evalExpression(expression.left, env);
        const right = this.evalExpression(expression.right, env);
        return this.applyBinary(expression.op, left, right, expression.loc);
      }
      case "logical": {
        const left = this.evalExpression(expression.left, env);
        if (expression.op === "&&") {
          return isTruthy(left)
            ? this.evalExpression(expression.right, env)
            : left;
        }
        return isTruthy(left)
          ? left
          : this.evalExpression(expression.right, env);
      }
      case "conditional":
        return isTruthy(this.evalExpression(expression.test, env))
          ? this.evalExpression(expression.consequent, env)
          : this.evalExpression(expression.alternate, env);
      case "member": {
        const object = this.evalExpression(expression.object, env);
        return this.readMember(object, expression.property, expression.loc);
      }
      case "index": {
        const object = this.evalExpression(expression.object, env);
        const key = this.evalExpression(expression.index, env);
        return this.readIndex(object, key, expression.loc);
      }
      case "call":
        return this.evalCall(expression, env);
      case "assignment": {
        if (expression.op === "=") {
          const value = this.evalExpression(expression.value, env);
          this.assignTarget(expression.target, value, env);
          return value;
        }
        const current = this.readAssignable(expression.target, env);
        const right = this.evalExpression(expression.value, env);
        const op = expression.op.slice(0, -1);
        const next = this.applyBinary(op, current, right, expression.loc);
        this.assignTarget(expression.target, next, env);
        return next;
      }
      default: {
        const exhaustive: never = expression;
        throw this.runtimeError(
          "INVALID_EXPRESSION",
          `Unsupported expression ${String(exhaustive)}.`,
          { line: 1, column: 1 },
        );
      }
    }
  }

  private readMember(
    object: DslValue,
    property: string,
    loc: SourceLocation,
  ): DslValue {
    if (FORBIDDEN_PROPERTY_KEYS.has(property)) {
      throw this.runtimeError(
        "FORBIDDEN_KEY",
        `Property "${property}" is forbidden.`,
        loc,
      );
    }
    if (typeof object === "string" || Array.isArray(object)) {
      if (property === "length") {
        return object.length;
      }
      if (typeof object === "string") {
        return null;
      }
      throw this.runtimeError(
        "UNKNOWN_PROPERTY",
        `Array property "${property}" is not available.`,
        loc,
      );
    }
    if (isDslObject(object)) {
      return hasOwn(object, property) ? (object[property] ?? null) : null;
    }
    if (object === null) {
      throw this.runtimeError(
        "TYPE_ERROR",
        `Cannot read property "${property}" of null.`,
        loc,
      );
    }
    throw this.runtimeError(
      "TYPE_ERROR",
      `Cannot read property "${property}" of ${typeof object}.`,
      loc,
    );
  }

  private readIndex(
    object: DslValue,
    key: DslValue,
    loc: SourceLocation,
  ): DslValue {
    if (typeof object === "string" || Array.isArray(object)) {
      if (
        typeof key !== "number" ||
        !Number.isInteger(key) ||
        key < 0 ||
        key >= object.length
      ) {
        return null;
      }
      return object[key] ?? null;
    }
    if (isDslObject(object)) {
      if (typeof key !== "string" && typeof key !== "number") {
        throw this.runtimeError(
          "TYPE_ERROR",
          "Object index must be a string or number.",
          loc,
        );
      }
      const property = String(key);
      if (FORBIDDEN_PROPERTY_KEYS.has(property)) {
        throw this.runtimeError(
          "FORBIDDEN_KEY",
          `Property "${property}" is forbidden.`,
          loc,
        );
      }
      return hasOwn(object, property) ? (object[property] ?? null) : null;
    }
    if (object === null) {
      throw this.runtimeError("TYPE_ERROR", "Cannot index null.", loc);
    }
    throw this.runtimeError(
      "TYPE_ERROR",
      `Cannot index value of type ${typeof object}.`,
      loc,
    );
  }

  private readAssignable(
    target: AssignableExpression,
    env: Environment,
  ): DslValue {
    if (target.kind === "identifier") {
      const value = env.get(target.name);
      if (value === undefined) {
        throw this.runtimeError(
          "UNKNOWN_IDENTIFIER",
          `Unknown identifier "${target.name}".`,
          target.loc,
        );
      }
      return value;
    }
    if (target.kind === "member") {
      const object = this.evalExpression(target.object, env);
      return this.readMember(object, target.property, target.loc);
    }
    const object = this.evalExpression(target.object, env);
    const key = this.evalExpression(target.index, env);
    return this.readIndex(object, key, target.loc);
  }

  private assignTarget(
    target: AssignableExpression,
    value: DslValue,
    env: Environment,
  ): void {
    if (target.kind === "identifier") {
      if (FORBIDDEN_PROPERTY_KEYS.has(target.name)) {
        throw this.runtimeError(
          "FORBIDDEN_KEY",
          `Identifier "${target.name}" is forbidden.`,
          target.loc,
        );
      }
      const result = env.set(target.name, value);
      if (result === "constant") {
        throw this.runtimeError(
          "IMMUTABLE_BINDING",
          `Cannot assign to constant "${target.name}".`,
          target.loc,
        );
      }
      if (result === "missing") {
        throw this.runtimeError(
          "UNKNOWN_IDENTIFIER",
          `Cannot assign to undeclared identifier "${target.name}".`,
          target.loc,
        );
      }
      return;
    }
    if (target.kind === "member") {
      const object = this.evalExpression(target.object, env);
      if (FORBIDDEN_PROPERTY_KEYS.has(target.property)) {
        throw this.runtimeError(
          "FORBIDDEN_KEY",
          `Property "${target.property}" is forbidden.`,
          target.loc,
        );
      }
      if (Array.isArray(object) || typeof object === "string") {
        throw this.runtimeError(
          "IMMUTABLE_BINDING",
          "Cannot assign properties on arrays or strings.",
          target.loc,
        );
      }
      if (!isDslObject(object)) {
        throw this.runtimeError(
          "TYPE_ERROR",
          "Assignment target must be an object.",
          target.loc,
        );
      }
      object[target.property] = value;
      return;
    }
    const object = this.evalExpression(target.object, env);
    const key = this.evalExpression(target.index, env);
    if (Array.isArray(object)) {
      if (
        typeof key !== "number" ||
        !Number.isInteger(key) ||
        key < 0 ||
        key >= MAX_DSL_COLLECTION_ENTRIES
      ) {
        throw this.runtimeError(
          "INVALID_INDEX",
          "Array index must be a non-negative bounded integer.",
          target.loc,
        );
      }
      object[key] = value;
      return;
    }
    if (typeof object === "string") {
      throw this.runtimeError(
        "IMMUTABLE_BINDING",
        "Cannot assign string indexes.",
        target.loc,
      );
    }
    if (!isDslObject(object)) {
      throw this.runtimeError(
        "TYPE_ERROR",
        "Assignment target must be an object or array.",
        target.loc,
      );
    }
    if (typeof key !== "string" && typeof key !== "number") {
      throw this.runtimeError(
        "INVALID_INDEX",
        "Object index must be a string or number.",
        target.loc,
      );
    }
    const property = String(key);
    if (FORBIDDEN_PROPERTY_KEYS.has(property)) {
      throw this.runtimeError(
        "FORBIDDEN_KEY",
        `Property "${property}" is forbidden.`,
        target.loc,
      );
    }
    object[property] = value;
  }

  private applyBinary(
    op: string,
    left: DslValue,
    right: DslValue,
    loc: SourceLocation,
  ): DslValue {
    if (op === "+") {
      if (typeof left === "number" && typeof right === "number") {
        const result = left + right;
        if (!Number.isFinite(result)) {
          throw this.runtimeError(
            "NUMERIC_ERROR",
            "Numeric addition produced a non-finite value.",
            loc,
          );
        }
        return result;
      }
      if (typeof left === "string" || typeof right === "string") {
        const stringifyOperand = (value: DslValue): string => {
          if (typeof value === "string") {
            return value;
          }
          if (typeof value === "number" || typeof value === "boolean") {
            return String(value);
          }
          if (value === null) {
            return "null";
          }
          throw this.runtimeError(
            "TYPE_ERROR",
            "Cannot concatenate arrays or objects into strings.",
            loc,
          );
        };
        const result = stringifyOperand(left) + stringifyOperand(right);
        if (result.length > MAX_DSL_STRING_CHARS) {
          throw this.runtimeError(
            "LIMIT_EXCEEDED",
            `String result exceeds ${MAX_DSL_STRING_CHARS} characters.`,
            loc,
          );
        }
        return result;
      }
      throw this.runtimeError(
        "TYPE_ERROR",
        'Operator "+" expects two numbers or at least one string.',
        loc,
      );
    }
    if (op === "<" || op === "<=" || op === ">" || op === ">=") {
      if (
        (typeof left === "number" && typeof right === "number") ||
        (typeof left === "string" && typeof right === "string")
      ) {
        switch (op) {
          case "<":
            return left < right;
          case "<=":
            return left <= right;
          case ">":
            return left > right;
          case ">=":
            return left >= right;
        }
      }
      throw this.runtimeError(
        "TYPE_ERROR",
        `Operator "${op}" expects two numbers or two strings.`,
        loc,
      );
    }
    if (op === "==" || op === "!=") {
      const equal = areValuesEqual(left, right);
      return op === "==" ? equal : !equal;
    }
    if (typeof left !== "number" || typeof right !== "number") {
      throw this.runtimeError(
        "TYPE_ERROR",
        `Operator "${op}" expects two numbers.`,
        loc,
      );
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      throw this.runtimeError(
        "NUMERIC_ERROR",
        "Arithmetic operands must be finite.",
        loc,
      );
    }
    let result: number;
    switch (op) {
      case "-":
        result = left - right;
        break;
      case "*":
        result = left * right;
        break;
      case "/":
        if (right === 0) {
          throw this.runtimeError(
            "DIVISION_BY_ZERO",
            "Division by zero is not allowed.",
            loc,
          );
        }
        result = left / right;
        break;
      case "%":
        if (right === 0) {
          throw this.runtimeError(
            "DIVISION_BY_ZERO",
            "Modulo by zero is not allowed.",
            loc,
          );
        }
        result = left % right;
        break;
      default:
        throw this.runtimeError(
          "UNSUPPORTED_OPERATION",
          `Unsupported operator "${op}".`,
          loc,
        );
    }
    if (!Number.isFinite(result)) {
      throw this.runtimeError(
        "NUMERIC_ERROR",
        "Arithmetic result must be finite.",
        loc,
      );
    }
    return result === 0 ? 0 : result;
  }

  private evalCall(
    expression: Extract<Expression, { kind: "call" }>,
    env: Environment,
  ): DslValue {
    if (expression.callee.kind === "member") {
      const member = expression.callee;
      if (
        member.object.kind === "identifier" &&
        member.object.name === "emit"
      ) {
        const args = expression.args.map((arg) =>
          this.evalExpression(arg, env),
        );
        if (args.length !== 1) {
          throw this.runtimeError(
            "INVALID_EMIT",
            `emit.${member.property} expects exactly one object argument.`,
            expression.loc,
          );
        }
        this.handleEmit(member.property, args[0] ?? null, expression.loc);
        return null;
      }
      throw this.runtimeError(
        "INVALID_CALL",
        "Only named functions, builtins and emit.* can be called.",
        expression.loc,
      );
    }
    if (expression.callee.kind !== "identifier") {
      throw this.runtimeError(
        "INVALID_CALL",
        "Only named functions, builtins and emit.* can be called.",
        expression.loc,
      );
    }
    const name = expression.callee.name;
    if (expression.args.length > MAX_CALL_ARGUMENTS) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Calls accept at most ${MAX_CALL_ARGUMENTS} arguments.`,
        expression.loc,
      );
    }
    const args = expression.args.map((arg) => this.evalExpression(arg, env));
    if (BUILTIN_NAMES.has(name)) {
      return this.callBuiltin(name, args, expression.loc);
    }
    const userFunction = this.functions.get(name);
    if (userFunction !== undefined) {
      return this.callUserFunction(userFunction, args, expression.loc);
    }
    throw this.runtimeError(
      "UNKNOWN_FUNCTION",
      `Unknown function "${name}".`,
      expression.loc,
    );
  }

  private callUserFunction(
    fn: { readonly params: readonly string[]; readonly body: Statement },
    args: readonly DslValue[],
    loc: SourceLocation,
  ): DslValue {
    if (args.length !== fn.params.length) {
      throw this.runtimeError(
        "ARITY_MISMATCH",
        `Function expects ${fn.params.length} argument(s) but received ${args.length}.`,
        loc,
      );
    }
    if (this.callDepth + 1 > this.maxDepth) {
      throw this.runtimeError(
        "LIMIT_EXCEEDED",
        `Call depth exceeds ${this.maxDepth}.`,
        loc,
      );
    }
    const callEnv = new Environment(this.globalEnv);
    for (let index = 0; index < fn.params.length; index += 1) {
      const param = fn.params[index];
      if (param === undefined) {
        continue;
      }
      callEnv.declare(param, args[index] ?? null, false);
    }
    this.callDepth += 1;
    const previousLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    try {
      const signal = this.execStatement(fn.body, callEnv);
      if (signal.kind === "return") {
        return signal.value ?? null;
      }
      return null;
    } finally {
      this.loopDepth = previousLoopDepth;
      this.callDepth -= 1;
    }
  }

  private requireNumber(
    args: readonly DslValue[],
    index: number,
    name: string,
    loc: SourceLocation,
  ): number {
    const value = args[index];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw this.runtimeError(
        "INVALID_ARGUMENT",
        `${name} argument ${index + 1} must be a finite number.`,
        loc,
      );
    }
    return value;
  }

  private requireArity(
    name: string,
    args: readonly DslValue[],
    min: number,
    max: number,
    loc: SourceLocation,
  ): void {
    if (args.length < min || args.length > max) {
      throw this.runtimeError(
        "INVALID_ARGUMENT",
        min === max
          ? `${name} expects ${min} argument(s).`
          : `${name} expects ${min}..${max} arguments.`,
        loc,
      );
    }
  }

  private formatValue(value: DslValue): string {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number") {
      return value === 0 ? "0" : String(value);
    }
    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }
    if (value === null) {
      return "null";
    }
    return JSON.stringify(value);
  }

  private callBuiltin(
    name: string,
    args: readonly DslValue[],
    loc: SourceLocation,
  ): DslValue {
    const numeric1 = (): number => {
      this.requireArity(name, args, 1, 1, loc);
      return this.requireNumber(args, 0, name, loc);
    };
    const numeric2 = (): [number, number] => {
      this.requireArity(name, args, 2, 2, loc);
      return [
        this.requireNumber(args, 0, name, loc),
        this.requireNumber(args, 1, name, loc),
      ];
    };
    try {
      switch (name) {
        case "abs":
          return Math.abs(numeric1());
        case "min": {
          this.requireArity(name, args, 1, MAX_CALL_ARGUMENTS, loc);
          let result = this.requireNumber(args, 0, name, loc);
          for (let index = 1; index < args.length; index += 1) {
            result = Math.min(
              result,
              this.requireNumber(args, index, name, loc),
            );
          }
          return result;
        }
        case "max": {
          this.requireArity(name, args, 1, MAX_CALL_ARGUMENTS, loc);
          let result = this.requireNumber(args, 0, name, loc);
          for (let index = 1; index < args.length; index += 1) {
            result = Math.max(
              result,
              this.requireNumber(args, index, name, loc),
            );
          }
          return result;
        }
        case "floor":
          return Math.floor(numeric1());
        case "ceil":
          return Math.ceil(numeric1());
        case "round":
          return Math.round(numeric1());
        case "sqrt": {
          const value = numeric1();
          if (value < 0) {
            throw this.runtimeError(
              "INVALID_ARGUMENT",
              "sqrt argument must be non-negative.",
              loc,
            );
          }
          return Math.sqrt(value);
        }
        case "pow": {
          const [base, exponent] = numeric2();
          return assertFiniteResult(
            Math.pow(base, exponent),
            "pow result is not finite",
          );
        }
        case "sin":
          return Math.sin(numeric1());
        case "cos":
          return Math.cos(numeric1());
        case "tan":
          return Math.tan(numeric1());
        case "asin": {
          const value = numeric1();
          if (value < -1 || value > 1) {
            throw new Error("asin argument must be within [-1, 1].");
          }
          return Math.asin(value);
        }
        case "acos": {
          const value = numeric1();
          if (value < -1 || value > 1) {
            throw new Error("acos argument must be within [-1, 1].");
          }
          return Math.acos(value);
        }
        case "atan":
          return Math.atan(numeric1());
        case "atan2": {
          const [y, x] = numeric2();
          return Math.atan2(y, x);
        }
        case "hypot": {
          this.requireArity(name, args, 1, MAX_CALL_ARGUMENTS, loc);
          let sum = 0;
          for (let index = 0; index < args.length; index += 1) {
            const value = this.requireNumber(args, index, name, loc);
            sum += value * value;
          }
          return Math.sqrt(sum);
        }
        case "clamp": {
          this.requireArity(name, args, 3, 3, loc);
          const value = this.requireNumber(args, 0, name, loc);
          const min = this.requireNumber(args, 1, name, loc);
          const max = this.requireNumber(args, 2, name, loc);
          if (min > max) {
            throw new Error("clamp minimum must not exceed maximum.");
          }
          return Math.min(max, Math.max(min, value));
        }
        case "lerp": {
          this.requireArity(name, args, 3, 3, loc);
          const a = this.requireNumber(args, 0, name, loc);
          const b = this.requireNumber(args, 1, name, loc);
          const t = this.requireNumber(args, 2, name, loc);
          return a + (b - a) * t;
        }
        case "mapRange": {
          this.requireArity(name, args, 5, 5, loc);
          const value = this.requireNumber(args, 0, name, loc);
          const inMin = this.requireNumber(args, 1, name, loc);
          const inMax = this.requireNumber(args, 2, name, loc);
          const outMin = this.requireNumber(args, 3, name, loc);
          const outMax = this.requireNumber(args, 4, name, loc);
          if (inMin === inMax) {
            return outMin;
          }
          const t = (value - inMin) / (inMax - inMin);
          return outMin + (outMax - outMin) * t;
        }
        case "smoothstep": {
          this.requireArity(name, args, 3, 3, loc);
          const edge0 = this.requireNumber(args, 0, name, loc);
          const edge1 = this.requireNumber(args, 1, name, loc);
          const x = this.requireNumber(args, 2, name, loc);
          if (edge0 === edge1) {
            return x < edge0 ? 0 : 1;
          }
          const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
          return t * t * (3 - 2 * t);
        }
        case "step": {
          const [edge, x] = numeric2();
          return x < edge ? 0 : 1;
        }
        case "sign": {
          const value = numeric1();
          return value === 0 ? 0 : value > 0 ? 1 : -1;
        }
        case "mod": {
          const [a, b] = numeric2();
          if (b === 0) {
            throw new Error("mod divisor must not be zero.");
          }
          const result = ((a % b) + b) % b;
          return result === 0 ? 0 : result;
        }
        case "fract": {
          const value = numeric1();
          return value - Math.floor(value);
        }
        case "random": {
          this.requireArity(name, args, 0, 0, loc);
          this.randomState = (this.randomState + 0x6d2b79f5) >>> 0;
          let t = this.randomState;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        }
        case "randomSeed": {
          this.requireArity(name, args, 1, 2, loc);
          const seed = this.requireNumber(args, 0, name, loc);
          const index =
            args.length === 2 ? this.requireNumber(args, 1, name, loc) : 0;
          return unitHash(seed, Math.trunc(index) ^ 0x5bd1e995);
        }
        case "noise1": {
          this.requireArity(name, args, 1, 2, loc);
          const x = this.requireNumber(args, 0, name, loc);
          const seed =
            args.length === 2
              ? this.requireNumber(args, 1, name, loc)
              : this.context.seed;
          const floor = Math.floor(x);
          const t = x - floor;
          const left = unitHash(seed, floor);
          const right = unitHash(seed, floor + 1);
          const smooth = t * t * (3 - 2 * t);
          return left + (right - left) * smooth;
        }
        case "rgba": {
          this.requireArity(name, args, 3, 4, loc);
          const r = Math.round(this.requireNumber(args, 0, name, loc));
          const g = Math.round(this.requireNumber(args, 1, name, loc));
          const b = Math.round(this.requireNumber(args, 2, name, loc));
          const a =
            args.length === 4 ? this.requireNumber(args, 3, name, loc) : 1;
          if (
            r < 0 ||
            r > 255 ||
            g < 0 ||
            g > 255 ||
            b < 0 ||
            b > 255 ||
            a < 0 ||
            a > 1
          ) {
            throw new Error("rgba channels must be 0..255 and alpha 0..1.");
          }
          return `rgba(${r}, ${g}, ${b}, ${formatAlpha(a)})`;
        }
        case "hsl": {
          this.requireArity(name, args, 3, 4, loc);
          const h = this.requireNumber(args, 0, name, loc);
          const s = this.requireNumber(args, 1, name, loc);
          const l = this.requireNumber(args, 2, name, loc);
          const a =
            args.length === 4 ? this.requireNumber(args, 3, name, loc) : 1;
          if (s < 0 || s > 100 || l < 0 || l > 100 || a < 0 || a > 1) {
            throw new Error(
              "hsl saturation/lightness must be 0..100 and alpha 0..1.",
            );
          }
          const [r, g, b] = hslToRgb(h, s, l);
          if (a === 1) {
            return `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`;
          }
          return `rgba(${r}, ${g}, ${b}, ${formatAlpha(a)})`;
        }
        case "hex": {
          this.requireArity(name, args, 1, 3, loc);
          if (args.length === 1) {
            const value = args[0];
            if (typeof value === "number" && Number.isFinite(value)) {
              if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
                throw new Error(
                  "hex number must be an integer in 0..16777215.",
                );
              }
              return `#${value.toString(16).padStart(6, "0")}`;
            }
            if (typeof value === "string" && isValidCanvasColor(value)) {
              const trimmed = value.trim();
              if (trimmed.startsWith("#")) {
                const digits = trimmed.slice(1).toLowerCase();
                if (digits.length === 3 || digits.length === 4) {
                  return `#${digits
                    .split("")
                    .map((char) => `${char}${char}`)
                    .join("")}`;
                }
                return `#${digits}`;
              }
              return trimmed;
            }
            throw new Error(
              "hex expects a hex color string, 0..16777215 number, or r/g/b.",
            );
          }
          const r = Math.round(this.requireNumber(args, 0, name, loc));
          const g = Math.round(this.requireNumber(args, 1, name, loc));
          const b = Math.round(this.requireNumber(args, 2, name, loc));
          if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
            throw new Error("hex channels must be 0..255.");
          }
          return `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`;
        }
        case "toString": {
          this.requireArity(name, args, 1, 1, loc);
          const value = args[0] ?? null;
          return ensureStringLength(this.formatValue(value));
        }
        case "length": {
          this.requireArity(name, args, 1, 1, loc);
          const value = args[0] ?? null;
          if (typeof value === "string" || Array.isArray(value)) {
            return value.length;
          }
          if (isDslObject(value)) {
            return Object.keys(value).length;
          }
          throw new Error("length expects a string, array or object.");
        }
        default:
          throw this.runtimeError(
            "UNKNOWN_FUNCTION",
            `Unknown builtin "${name}".`,
            loc,
          );
      }
    } catch (error: unknown) {
      if (error instanceof DslRuntimeError) {
        throw error;
      }
      throw this.runtimeError(
        "INVALID_ARGUMENT",
        error instanceof Error ? error.message : `${name} failed.`,
        loc,
      );
    }
  }

  private requireEmitObject(
    value: DslValue,
    method: string,
    loc: SourceLocation,
  ): { [key: string]: DslValue } {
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
    value: DslValue | undefined,
    field: string,
    loc: SourceLocation,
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
    loc: SourceLocation,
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
    value: DslValue,
    field: string,
    loc: SourceLocation,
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
    value: DslValue | undefined,
    loc: SourceLocation,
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
    rawValue: DslValue,
    loc: SourceLocation,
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
    value: DslValue | undefined,
    loc: SourceLocation,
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
    value: DslValue,
    loc: SourceLocation,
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
    input: { [key: string]: DslValue },
    loc: SourceLocation,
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
    input: { [key: string]: DslValue },
    loc: SourceLocation,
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
    value: DslValue | undefined,
    field: string,
    loc: SourceLocation,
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
    input: { [key: string]: DslValue },
    loc: SourceLocation,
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
    input: { [key: string]: DslValue },
    loc: SourceLocation,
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
  let statements: readonly Statement[];
  try {
    statements = parseProgramInternal(source).statements;
  } catch (error: unknown) {
    const out =
      error instanceof DslSyntaxError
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
  const interpreter = new Interpreter(statements, context, options);
  try {
    interpreter.execute();
  } catch (error: unknown) {
    const out =
      error instanceof DslRuntimeError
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
