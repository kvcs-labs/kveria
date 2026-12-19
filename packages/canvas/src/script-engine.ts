/**
 * Shared bounded, browser-safe safe-script lexer/parser/interpreter used by
 * the Canvas generator DSL (`kveria-motion-dsl`) and actor behavior DSL
 * (`kveria-behavior-dsl`).
 *
 * Pure TypeScript with deterministic seeded PRNG, no `eval`/`new Function`, no
 * host globals, read-only snapshot protection and strict step/depth/loop
 * budgets. Internal module not re-exported from the package barrel.
 */
import { CANVAS_LIMITS } from "./limits.ts";
import { isValidCanvasColor } from "./validation.ts";

/** Maximum characters in a DSL string or concatenated string value. */
export const MAX_DSL_STRING_CHARS = CANVAS_LIMITS.maxTextChars;

/** Maximum entries in DSL arrays/objects before hitting the bound. */
export const MAX_DSL_COLLECTION_ENTRIES = CANVAS_LIMITS.maxJsonEntries;

/** Maximum builtin/call arguments accepted per call. */
export const MAX_CALL_ARGUMENTS = 64;

export const FORBIDDEN_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Structured script parse/validation/execution diagnostic. */
export interface ScriptDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  readonly column: number;
}

/** Options controlling one script lex/parse invocation. */
export interface ScriptProgramOptions {
  readonly maxProgramChars: number;
  readonly programLabel: string;
  readonly maxDepth: number;
  readonly reservedNames: ReadonlySet<string>;
}

/** Resource usage counters reported by script execution. */
export interface ScriptUsage {
  readonly steps: number;
  readonly operations: number;
  readonly iterations: number;
}

/** Source line/column location for a script token or AST node. */
export interface ScriptSourceLocation {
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

export const BUILTIN_NAMES: ReadonlySet<string> = new Set([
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

export class ScriptSyntaxError extends Error {
  readonly code: string;
  readonly line: number;
  readonly column: number;

  constructor(code: string, message: string, line: number, column: number) {
    super(message);
    this.name = "ScriptSyntaxError";
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

export class ScriptRuntimeError extends Error {
  readonly code: string;
  readonly line: number;
  readonly column: number;

  constructor(code: string, message: string, line: number, column: number) {
    super(message);
    this.name = "ScriptRuntimeError";
    this.code = code;
    this.line = line;
    this.column = column;
  }
}

export function createScriptDiagnostic(
  code: string,
  message: string,
  line: number,
  column: number,
): ScriptDiagnostic {
  return { code, message, line, column };
}

export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

interface LexResult {
  readonly tokens: readonly Token[];
}

export function lexScriptProgram(
  source: string,
  options: ScriptProgramOptions,
): LexResult {
  if (typeof source !== "string") {
    throw new ScriptSyntaxError(
      "INVALID_PROGRAM",
      `${options.programLabel} source must be a string.`,
      1,
      1,
    );
  }
  if (source.length > options.maxProgramChars) {
    throw new ScriptSyntaxError(
      "LIMIT_EXCEEDED",
      `${options.programLabel} exceeds ${options.maxProgramChars} characters.`,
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
        throw new ScriptSyntaxError(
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
          throw new ScriptSyntaxError(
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
        throw new ScriptSyntaxError(
          "INVALID_NUMBER",
          "Invalid numeric literal suffix.",
          tokenLine,
          tokenColumn,
        );
      }
      const numberValue = Number(text);
      if (!Number.isFinite(numberValue)) {
        throw new ScriptSyntaxError(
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
          throw new ScriptSyntaxError(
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
                throw new ScriptSyntaxError(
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
              throw new ScriptSyntaxError(
                "UNSAFE_VALUE",
                "String escape must not produce control characters.",
                line,
                column,
              );
            }
            value += String.fromCharCode(code);
          } else {
            throw new ScriptSyntaxError(
              "INVALID_ESCAPE",
              `Unsupported escape sequence "\\${escaped}".`,
              line,
              column,
            );
          }
          if (value.length > MAX_DSL_STRING_CHARS) {
            throw new ScriptSyntaxError(
              "LIMIT_EXCEEDED",
              `String literal exceeds ${MAX_DSL_STRING_CHARS} characters.`,
              tokenLine,
              tokenColumn,
            );
          }
          continue;
        }
        if (next.charCodeAt(0) < 0x20 && next !== "\t") {
          throw new ScriptSyntaxError(
            "UNSAFE_VALUE",
            "String literal must not contain control characters.",
            tokenLine,
            tokenColumn,
          );
        }
        value += next;
        if (value.length > MAX_DSL_STRING_CHARS) {
          throw new ScriptSyntaxError(
            "LIMIT_EXCEEDED",
            `String literal exceeds ${MAX_DSL_STRING_CHARS} characters.`,
            tokenLine,
            tokenColumn,
          );
        }
      }
      if (!closed) {
        throw new ScriptSyntaxError(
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
        throw new ScriptSyntaxError(
          "LIMIT_EXCEEDED",
          "Identifier exceeds maximum length.",
          tokenLine,
          tokenColumn,
        );
      }
      if (FORBIDDEN_PROPERTY_KEYS.has(name)) {
        throw new ScriptSyntaxError(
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
    throw new ScriptSyntaxError(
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
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "member";
      readonly object: Expression;
      readonly property: string;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "index";
      readonly object: Expression;
      readonly index: Expression;
      readonly loc: ScriptSourceLocation;
    };

type Expression =
  | {
      readonly kind: "number";
      readonly value: number;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "string";
      readonly value: string;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "boolean";
      readonly value: boolean;
      readonly loc: ScriptSourceLocation;
    }
  | { readonly kind: "null"; readonly loc: ScriptSourceLocation }
  | {
      readonly kind: "identifier";
      readonly name: string;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "array";
      readonly elements: readonly Expression[];
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "object";
      readonly entries: readonly {
        readonly key: string;
        readonly value: Expression;
        readonly loc: ScriptSourceLocation;
      }[];
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "unary";
      readonly op: "-" | "+" | "!";
      readonly operand: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "binary";
      readonly op: string;
      readonly left: Expression;
      readonly right: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "logical";
      readonly op: "&&" | "||";
      readonly left: Expression;
      readonly right: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "conditional";
      readonly test: Expression;
      readonly consequent: Expression;
      readonly alternate: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "member";
      readonly object: Expression;
      readonly property: string;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "index";
      readonly object: Expression;
      readonly index: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "call";
      readonly callee: Expression;
      readonly args: readonly Expression[];
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "assignment";
      readonly op: "=" | "+=" | "-=" | "*=" | "/=";
      readonly target: AssignableExpression;
      readonly value: Expression;
      readonly loc: ScriptSourceLocation;
    };

type Statement =
  | { readonly kind: "empty"; readonly loc: ScriptSourceLocation }
  | {
      readonly kind: "block";
      readonly body: readonly Statement[];
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "variable";
      readonly declarationKind: "let" | "const";
      readonly declarations: readonly {
        readonly name: string;
        readonly init: Expression | null;
        readonly loc: ScriptSourceLocation;
      }[];
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "expression";
      readonly expression: Expression;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "if";
      readonly test: Expression;
      readonly consequent: Statement;
      readonly alternate: Statement | null;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "for";
      readonly init: Statement | null;
      readonly test: Expression | null;
      readonly update: Expression | null;
      readonly body: Statement;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "while";
      readonly test: Expression;
      readonly body: Statement;
      readonly loc: ScriptSourceLocation;
    }
  | {
      readonly kind: "return";
      readonly value: Expression | null;
      readonly loc: ScriptSourceLocation;
    }
  | { readonly kind: "break"; readonly loc: ScriptSourceLocation }
  | { readonly kind: "continue"; readonly loc: ScriptSourceLocation }
  | {
      readonly kind: "function";
      readonly name: string;
      readonly params: readonly string[];
      readonly body: Statement;
      readonly loc: ScriptSourceLocation;
    };

class Parser {
  private readonly tokens: readonly Token[];
  private readonly reservedNames: ReadonlySet<string>;
  private readonly maxDepth: number;
  private index = 0;
  private expressionDepth = 0;
  private statementDepth = 0;

  constructor(tokens: readonly Token[], options: ScriptProgramOptions) {
    this.tokens = tokens;
    this.reservedNames = options.reservedNames;
    this.maxDepth = options.maxDepth;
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
    throw new ScriptSyntaxError(code, message, token.line, token.column);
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
    if (this.reservedNames.has(token.value)) {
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

  private withStatementDepth<T>(fn: () => T, loc: ScriptSourceLocation): T {
    this.statementDepth += 1;
    if (this.statementDepth > this.maxDepth) {
      throw new ScriptSyntaxError(
        "LIMIT_EXCEEDED",
        `Statement nesting exceeds ${this.maxDepth}.`,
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
    const loc: ScriptSourceLocation = {
      line: token.line,
      column: token.column,
    };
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
    const loc: ScriptSourceLocation = { line: open.line, column: open.column };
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
    const loc: ScriptSourceLocation = {
      line: keyword.line,
      column: keyword.column,
    };
    const declarations: {
      readonly name: string;
      readonly init: Expression | null;
      readonly loc: ScriptSourceLocation;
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
    const loc: ScriptSourceLocation = {
      line: token.line,
      column: token.column,
    };
    this.expressionDepth += 1;
    if (this.expressionDepth > this.maxDepth) {
      throw new ScriptSyntaxError(
        "LIMIT_EXCEEDED",
        `Expression nesting exceeds ${this.maxDepth}.`,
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
    const loc: ScriptSourceLocation = {
      line: token.line,
      column: token.column,
    };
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
        readonly loc: ScriptSourceLocation;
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

/** Exported alias for parsed script statements. */
export type ScriptStatement = Statement;

/** Result of parsing a script program. */
export interface ScriptParsedProgram {
  readonly statements: readonly ScriptStatement[];
}

/**
 * Parses a bounded safe-script program into an AST without executing it.
 *
 * @param source Program source text.
 * @param options Lex/parse profile options.
 * @returns Parsed program AST.
 */
export function parseScriptProgramInternal(
  source: string,
  options: ScriptProgramOptions,
): ScriptParsedProgram {
  const { tokens } = lexScriptProgram(source, options);
  const parser = new Parser(tokens, options);
  const statements = parser.parseProgram();
  return { statements };
}

export type ScriptValue =
  | number
  | string
  | boolean
  | null
  | ScriptValue[]
  | { [key: string]: ScriptValue };

export interface Binding {
  value: ScriptValue;
  readonly constant: boolean;
}

export class Environment {
  private readonly variables = new Map<string, Binding>();
  private readonly parent: Environment | null;

  constructor(parent: Environment | null = null) {
    this.parent = parent;
  }

  declare(name: string, value: ScriptValue, constant: boolean): void {
    this.variables.set(name, { value, constant });
  }

  hasOwn(name: string): boolean {
    return this.variables.has(name);
  }

  get(name: string): ScriptValue | undefined {
    const own = this.variables.get(name);
    if (own !== undefined) {
      return own.value;
    }
    return this.parent?.get(name);
  }

  set(name: string, value: ScriptValue): "ok" | "missing" | "constant" {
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

export interface ControlSignal {
  readonly kind: "normal" | "break" | "continue" | "return";
  readonly value?: ScriptValue;
}

export const NORMAL_SIGNAL: ControlSignal = { kind: "normal" };

export function isDslObject(
  value: ScriptValue,
): value is { [key: string]: ScriptValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTruthy(value: ScriptValue): boolean {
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

function areValuesEqual(left: ScriptValue, right: ScriptValue): boolean {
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

/**
 * Clamps an optional positive execution limit to a hard maximum.
 *
 * @param value Caller-provided limit.
 * @param hard Hard maximum limit.
 * @returns Clamped positive integer limit.
 */
export function clampScriptLimit(
  value: number | undefined,
  hard: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return hard;
  }
  return Math.min(hard, Math.floor(value));
}

export function containsUnsafeMarkup(value: string): boolean {
  return (
    /<\s*\/?\s*(?:script|iframe|object|embed|style|link|meta)\b/i.test(value) ||
    /javascript\s*:/i.test(value) ||
    /vbscript\s*:/i.test(value) ||
    /data\s*:\s*text\/html/i.test(value)
  );
}

/** Predeclared read-only/mutable binding injected into a script environment. */
export interface ScriptPredeclaredBinding {
  readonly name: string;
  readonly value: ScriptValue;
  readonly constant?: boolean;
}

/** Options accepted by {@link ScriptInterpreter}. */
export interface ScriptInterpreterOptions {
  readonly seed: number;
  readonly predeclared: readonly ScriptPredeclaredBinding[];
  readonly reservedNames: ReadonlySet<string>;
  readonly maxSteps: number;
  readonly maxLoopIterations: number;
  readonly maxDepth: number;
  readonly emitIdentifierMessage: string;
  readonly readOnlyObjects?: WeakSet<object>;
}

/** Shared bounded safe-script interpreter base class. */
export class ScriptInterpreter {
  private readonly statements: readonly Statement[];
  private readonly reservedNames: ReadonlySet<string>;
  private readonly maxSteps: number;
  private readonly maxLoopIterations: number;
  private readonly maxDepth: number;
  private readonly emitIdentifierMessage: string;
  private readonly readOnlyObjects: WeakSet<object> | undefined;
  protected readonly seed: number;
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

  constructor(
    statements: readonly Statement[],
    options: ScriptInterpreterOptions,
  ) {
    this.statements = statements;
    this.maxSteps = options.maxSteps;
    this.maxLoopIterations = options.maxLoopIterations;
    this.maxDepth = options.maxDepth;
    this.reservedNames = options.reservedNames;
    this.readOnlyObjects = options.readOnlyObjects;
    this.seed = options.seed;
    this.emitIdentifierMessage = options.emitIdentifierMessage;
    this.randomState = mixNumberToUint32(options.seed, 0x1234567);
    for (const binding of options.predeclared) {
      this.globalEnv.declare(
        binding.name,
        binding.value,
        binding.constant !== false,
      );
    }
  }

  getUsage(): ScriptUsage {
    return {
      steps: this.steps,
      operations: this.operations,
      iterations: this.iterations,
    };
  }

  protected onEmit(
    method: string,
    _args: readonly ScriptValue[],
    loc: ScriptSourceLocation,
  ): ScriptValue {
    throw this.runtimeError(
      "INVALID_EMIT",
      `emit.${method} is not supported.`,
      loc,
    );
  }

  private assertMutableTarget(object: object, loc: ScriptSourceLocation): void {
    if (this.readOnlyObjects?.has(object) === true) {
      throw this.runtimeError(
        "IMMUTABLE_BINDING",
        "Cannot mutate a read-only snapshot value.",
        loc,
      );
    }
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
        throw new ScriptRuntimeError(
          "INVALID_RETURN",
          "return statement is only valid inside a function.",
          statement.loc.line,
          statement.loc.column,
        );
      }
      if (signal.kind === "break" || signal.kind === "continue") {
        throw new ScriptRuntimeError(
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
    loc: ScriptSourceLocation,
  ): void {
    if (this.functions.has(name)) {
      throw new ScriptRuntimeError(
        "DUPLICATE_FUNCTION",
        `Function "${name}" is already declared.`,
        loc.line,
        loc.column,
      );
    }
    this.functions.set(name, { params, body });
  }

  private tick(loc: ScriptSourceLocation): void {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new ScriptRuntimeError(
        "LIMIT_EXCEEDED",
        `Execution exceeds ${this.maxSteps} steps.`,
        loc.line,
        loc.column,
      );
    }
  }

  private recordIteration(loc: ScriptSourceLocation): void {
    this.iterations += 1;
    if (this.iterations > this.maxLoopIterations) {
      throw new ScriptRuntimeError(
        "LIMIT_EXCEEDED",
        `Loop iterations exceed ${this.maxLoopIterations}.`,
        loc.line,
        loc.column,
      );
    }
  }

  protected runtimeError(
    code: string,
    message: string,
    loc: ScriptSourceLocation,
  ): ScriptRuntimeError {
    return new ScriptRuntimeError(code, message, loc.line, loc.column);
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
          if (this.reservedNames.has(declaration.name)) {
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

  private evalExpression(
    expression: Expression,
    env: Environment,
  ): ScriptValue {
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
            this.emitIdentifierMessage,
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
        const values: ScriptValue[] = [];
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
        const object: { [key: string]: ScriptValue } = Object.create(null) as {
          [key: string]: ScriptValue;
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
    object: ScriptValue,
    property: string,
    loc: ScriptSourceLocation,
  ): ScriptValue {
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
    object: ScriptValue,
    key: ScriptValue,
    loc: ScriptSourceLocation,
  ): ScriptValue {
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
  ): ScriptValue {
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
    value: ScriptValue,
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
      this.assertMutableTarget(object, target.loc);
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
      this.assertMutableTarget(object, target.loc);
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
    this.assertMutableTarget(object, target.loc);
    object[property] = value;
  }

  private applyBinary(
    op: string,
    left: ScriptValue,
    right: ScriptValue,
    loc: ScriptSourceLocation,
  ): ScriptValue {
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
        const stringifyOperand = (value: ScriptValue): string => {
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
  ): ScriptValue {
    if (expression.callee.kind === "member") {
      const member = expression.callee;
      if (
        member.object.kind === "identifier" &&
        member.object.name === "emit"
      ) {
        const args = expression.args.map((arg) =>
          this.evalExpression(arg, env),
        );
        return this.onEmit(member.property, args, expression.loc);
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
    args: readonly ScriptValue[],
    loc: ScriptSourceLocation,
  ): ScriptValue {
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
    args: readonly ScriptValue[],
    index: number,
    name: string,
    loc: ScriptSourceLocation,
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
    args: readonly ScriptValue[],
    min: number,
    max: number,
    loc: ScriptSourceLocation,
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

  private formatValue(value: ScriptValue): string {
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
    args: readonly ScriptValue[],
    loc: ScriptSourceLocation,
  ): ScriptValue {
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
              : this.seed;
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
      if (error instanceof ScriptRuntimeError) {
        throw error;
      }
      throw this.runtimeError(
        "INVALID_ARGUMENT",
        error instanceof Error ? error.message : `${name} failed.`,
        loc,
      );
    }
  }
}
