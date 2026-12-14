import type {
  CommandArgFieldSchema,
  CommandSchemaValidator,
  CommandValidationError,
  ParsedSlashToken,
  SlashTokenizeResult,
} from "./types.ts";

/** Canonical identifier pattern for command names, subcommands, and long flags. */
const COMMAND_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const SHORT_FLAG_PATTERN = /^[a-zA-Z]$/;
const INTEGER_STRING_PATTERN = /^-?\d+$/;

/** Keys rejected across command names, flags, and argument records to prevent prototype pollution. */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Checks whether `key` matches a prototype-pollution hazard key (`__proto__`,
 * `constructor`, or `prototype`, case-insensitively).
 *
 * @param key Candidate property, command, or flag key.
 * @returns `true` if the key is forbidden.
 */
export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase());
}

function setSafeOwnProperty<T>(
  target: Record<string, T>,
  key: string,
  value: T,
): void {
  if (isForbiddenKey(key)) {
    throw new Error(`Forbidden property key: '${key}'.`);
  }
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isFiniteDecimalString(value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  let idx = value[0] === "-" ? 1 : 0;
  if (idx >= value.length) {
    return false;
  }
  let intDigits = 0;
  while (idx < value.length && value[idx]! >= "0" && value[idx]! <= "9") {
    intDigits += 1;
    idx += 1;
  }
  let fracDigits = 0;
  if (idx < value.length && value[idx] === ".") {
    idx += 1;
    while (idx < value.length && value[idx]! >= "0" && value[idx]! <= "9") {
      fracDigits += 1;
      idx += 1;
    }
  }
  if (intDigits === 0 && fracDigits === 0) {
    return false;
  }
  if (idx < value.length && (value[idx] === "e" || value[idx] === "E")) {
    idx += 1;
    if (idx < value.length && (value[idx] === "+" || value[idx] === "-")) {
      idx += 1;
    }
    let expDigits = 0;
    while (idx < value.length && value[idx]! >= "0" && value[idx]! <= "9") {
      expDigits += 1;
      idx += 1;
    }
    if (expDigits === 0) {
      return false;
    }
  }
  return idx === value.length && Number.isFinite(Number(value));
}

function makeError(
  field: string,
  code: CommandValidationError["code"],
  message: string,
): CommandValidationError {
  return { field, code, message };
}

function summarizeErrors(errors: readonly CommandValidationError[]): string {
  if (errors.length === 0) {
    return "Command validation failed.";
  }
  return errors.map((err) => err.message).join(" ");
}

function appendRawFlag(
  flags: Record<string, string | boolean | readonly string[]>,
  name: string,
  value: string | boolean,
): void {
  if (isForbiddenKey(name)) {
    return;
  }
  const existing = Object.hasOwn(flags, name) ? flags[name] : undefined;
  if (existing === undefined) {
    setSafeOwnProperty(flags, name, value);
    return;
  }
  if (typeof value === "string") {
    if (Array.isArray(existing)) {
      const prev = existing as readonly string[];
      setSafeOwnProperty(flags, name, [...prev, value]);
      return;
    }
    if (typeof existing === "string") {
      setSafeOwnProperty(flags, name, [existing, value]);
      return;
    }
  }
  setSafeOwnProperty(flags, name, value);
}

/**
 * Tokenizes a raw slash command string into command name, ordered positional/flag
 * tokens, and schema-less positional/flag views.
 *
 * Supports double quotes (`"..."`), single quotes (`'...'`), backslash escapes,
 * long flags (`--flag`, `--flag=value`, `--no-flag`), single-character short flags
 * (`-f`, `-f=value`), negative numeric positionals (`-1`), and the `--` end-of-flags
 * separator.
 *
 * Time Complexity: O(N), where N is the input character length.
 * Space Complexity: O(N) for emitted tokens.
 *
 * @param input Raw user input expected to start with `/`.
 * @returns Structured token stream or a `SYNTAX_ERROR` failure.
 */
export function tokenizeSlashCommand(input: string): SlashTokenizeResult {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) {
    const err = makeError(
      "input",
      "SYNTAX_ERROR",
      "Slash command input must start with '/'.",
    );
    return { ok: false, errors: [err], message: err.message };
  }

  const rawTokens: {
    readonly text: string;
    readonly quoted: boolean;
    readonly hadFlagPrefix: boolean;
  }[] = [];

  let i = 1;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) {
      i += 1;
    }
    if (i >= trimmed.length) {
      break;
    }

    let current = "";
    let quoted = false;
    let hadFlagPrefix = false;
    let quoteChar: '"' | "'" | null = null;

    if (trimmed[i] === "-") {
      hadFlagPrefix = true;
    }

    while (i < trimmed.length) {
      const ch = trimmed[i]!;
      if (quoteChar !== null) {
        if (ch === "\\" && quoteChar === '"') {
          if (i + 1 >= trimmed.length) {
            const err = makeError(
              "input",
              "SYNTAX_ERROR",
              "Trailing backslash inside quoted argument.",
            );
            return { ok: false, errors: [err], message: err.message };
          }
          const next = trimmed[i + 1]!;
          if (next === "n") {
            current += "\n";
          } else if (next === "t") {
            current += "\t";
          } else {
            current += next;
          }
          i += 2;
          continue;
        }
        if (ch === quoteChar) {
          quoteChar = null;
          i += 1;
          continue;
        }
        current += ch;
        i += 1;
        continue;
      }

      if (/\s/.test(ch)) {
        break;
      }

      if (ch === '"' || ch === "'") {
        quoted = true;
        quoteChar = ch;
        i += 1;
        continue;
      }

      if (ch === "\\") {
        if (i + 1 >= trimmed.length) {
          const err = makeError(
            "input",
            "SYNTAX_ERROR",
            "Trailing backslash escape in slash command.",
          );
          return { ok: false, errors: [err], message: err.message };
        }
        current += trimmed[i + 1]!;
        i += 2;
        continue;
      }

      current += ch;
      i += 1;
    }

    if (quoteChar !== null) {
      const err = makeError(
        "input",
        "SYNTAX_ERROR",
        `Unclosed ${quoteChar === '"' ? "double" : "single"} quote in slash command.`,
      );
      return { ok: false, errors: [err], message: err.message };
    }

    rawTokens.push({ text: current, quoted, hadFlagPrefix });
  }

  const head = rawTokens[0];
  if (head === undefined || head.quoted || head.text.length === 0) {
    const err = makeError(
      "command",
      "SYNTAX_ERROR",
      "Missing command name after '/'.",
    );
    return { ok: false, errors: [err], message: err.message };
  }

  if (!COMMAND_NAME_PATTERN.test(head.text) || isForbiddenKey(head.text)) {
    const err = makeError(
      "command",
      "SYNTAX_ERROR",
      `Invalid or forbidden command name: '/${head.text}'.`,
    );
    return { ok: false, errors: [err], message: err.message };
  }

  const tokens: ParsedSlashToken[] = [];
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | readonly string[]> = {};
  let endOfFlags = false;

  for (let idx = 1; idx < rawTokens.length; idx += 1) {
    const token = rawTokens[idx]!;
    if (endOfFlags || token.quoted || !token.hadFlagPrefix) {
      tokens.push({
        kind: "positional",
        value: token.text,
        quoted: token.quoted,
      });
      positionals.push(token.text);
      continue;
    }

    if (token.text === "--") {
      endOfFlags = true;
      continue;
    }

    if (token.text === "-") {
      tokens.push({ kind: "positional", value: "-", quoted: false });
      positionals.push("-");
      continue;
    }

    // Preserve negative numeric literals like `-1` or `-3.5` as positional values.
    if (
      token.text.startsWith("-") &&
      !token.text.startsWith("--") &&
      isFiniteDecimalString(token.text)
    ) {
      tokens.push({
        kind: "positional",
        value: token.text,
        quoted: false,
      });
      positionals.push(token.text);
      continue;
    }

    if (token.text.startsWith("--")) {
      const body = token.text.slice(2);
      const eqIdx = body.indexOf("=");
      const rawName = eqIdx >= 0 ? body.slice(0, eqIdx) : body;
      const inlineValue = eqIdx >= 0 ? body.slice(eqIdx + 1) : undefined;

      if (!COMMAND_NAME_PATTERN.test(rawName) || isForbiddenKey(rawName)) {
        const err = makeError(
          `--${rawName}`,
          "SYNTAX_ERROR",
          `Invalid or forbidden flag syntax: '${token.text}'.`,
        );
        return { ok: false, errors: [err], message: err.message };
      }

      if (rawName.startsWith("no-") && rawName.length > 3) {
        if (inlineValue !== undefined) {
          const err = makeError(
            `--${rawName}`,
            "SYNTAX_ERROR",
            `Negated flag '--${rawName}' cannot take an inline '=value'.`,
          );
          return { ok: false, errors: [err], message: err.message };
        }
        const canonical = rawName.slice(3);
        if (isForbiddenKey(canonical)) {
          const err = makeError(
            `--${rawName}`,
            "SYNTAX_ERROR",
            `Forbidden flag name: '--${rawName}'.`,
          );
          return { ok: false, errors: [err], message: err.message };
        }
        tokens.push({
          kind: "flag",
          name: canonical,
          isShort: false,
          negated: true,
        });
        appendRawFlag(flags, canonical, false);
        continue;
      }

      tokens.push({
        kind: "flag",
        name: rawName,
        isShort: false,
        inlineValue,
        negated: false,
      });
      appendRawFlag(
        flags,
        rawName,
        inlineValue !== undefined ? inlineValue : true,
      );
      continue;
    }

    // Short flag (`-f` or `-f=value`).
    const body = token.text.slice(1);
    const eqIdx = body.indexOf("=");
    const shortName = eqIdx >= 0 ? body.slice(0, eqIdx) : body;
    const inlineValue = eqIdx >= 0 ? body.slice(eqIdx + 1) : undefined;
    if (!SHORT_FLAG_PATTERN.test(shortName)) {
      const err = makeError(
        token.text,
        "SYNTAX_ERROR",
        `Invalid short flag '${token.text}'; use '--${body}' for multi-character flags.`,
      );
      return { ok: false, errors: [err], message: err.message };
    }

    tokens.push({
      kind: "flag",
      name: shortName,
      isShort: true,
      inlineValue,
      negated: false,
    });
    appendRawFlag(
      flags,
      shortName,
      inlineValue !== undefined ? inlineValue : true,
    );
  }

  return {
    ok: true,
    commandName: head.text,
    positionals,
    flags,
    tokens,
  };
}

function parseBooleanLiteral(
  raw: string,
  field: string,
): { ok: true; value: boolean } | { ok: false; error: CommandValidationError } {
  const lower = raw.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes" || lower === "on") {
    return { ok: true, value: true };
  }
  if (lower === "false" || lower === "0" || lower === "no" || lower === "off") {
    return { ok: true, value: false };
  }
  return {
    ok: false,
    error: makeError(
      field,
      "INVALID_TYPE",
      `Expected boolean for '${field}', received '${raw}'.`,
    ),
  };
}

function coerceAndValidateScalar(
  rawValue: unknown,
  field: CommandArgFieldSchema,
  fromStringToken: boolean,
):
  | { ok: true; value: string | number | boolean }
  | { ok: false; error: CommandValidationError } {
  const name = field.name;

  switch (field.type) {
    case "boolean": {
      if (typeof rawValue === "boolean") {
        return { ok: true, value: rawValue };
      }
      if (typeof rawValue === "string") {
        return parseBooleanLiteral(rawValue, name);
      }
      return {
        ok: false,
        error: makeError(
          name,
          "INVALID_TYPE",
          `Expected boolean for '${name}'.`,
        ),
      };
    }

    case "int": {
      let num: number;
      if (typeof rawValue === "number") {
        num = rawValue;
      } else if (typeof rawValue === "string") {
        const trimmed = rawValue.trim();
        if (!INTEGER_STRING_PATTERN.test(trimmed)) {
          return {
            ok: false,
            error: makeError(
              name,
              "INVALID_TYPE",
              `Expected integer for '${name}', received '${rawValue}'.`,
            ),
          };
        }
        num = Number(trimmed);
      } else {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Expected integer for '${name}'.`,
          ),
        };
      }

      if (!Number.isSafeInteger(num)) {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Expected safe integer for '${name}'.`,
          ),
        };
      }
      if (field.min !== undefined && num < field.min) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must be >= ${field.min}; received ${num}.`,
          ),
        };
      }
      if (field.max !== undefined && num > field.max) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must be <= ${field.max}; received ${num}.`,
          ),
        };
      }
      return { ok: true, value: num };
    }

    case "number": {
      let num: number;
      if (typeof rawValue === "number") {
        num = rawValue;
      } else if (typeof rawValue === "string") {
        const trimmed = rawValue.trim();
        if (!isFiniteDecimalString(trimmed)) {
          return {
            ok: false,
            error: makeError(
              name,
              "INVALID_TYPE",
              `Expected number for '${name}', received '${rawValue}'.`,
            ),
          };
        }
        num = Number(trimmed);
      } else {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Expected number for '${name}'.`,
          ),
        };
      }

      if (!Number.isFinite(num)) {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Argument '${name}' must be a finite number.`,
          ),
        };
      }
      if (field.min !== undefined && num < field.min) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must be >= ${field.min}; received ${num}.`,
          ),
        };
      }
      if (field.max !== undefined && num > field.max) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must be <= ${field.max}; received ${num}.`,
          ),
        };
      }
      return { ok: true, value: num };
    }

    case "enum": {
      const allowed = field.values ?? [];
      if (typeof rawValue !== "string") {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Expected string enum value for '${name}'.`,
          ),
        };
      }
      const normalized = field.trim === false ? rawValue : rawValue.trim();
      const matched =
        allowed.find((v) => v === normalized) ??
        allowed.find((v) => v.toLowerCase() === normalized.toLowerCase());
      if (matched === undefined) {
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_ENUM",
            `Invalid value '${normalized}' for '${name}'; expected one of: ${allowed.join(", ")}.`,
          ),
        };
      }
      return { ok: true, value: matched };
    }

    case "string": {
      if (typeof rawValue !== "string") {
        if (!fromStringToken && typeof rawValue === "number") {
          return {
            ok: false,
            error: makeError(
              name,
              "INVALID_TYPE",
              `Expected string for '${name}', received number.`,
            ),
          };
        }
        return {
          ok: false,
          error: makeError(
            name,
            "INVALID_TYPE",
            `Expected string for '${name}'.`,
          ),
        };
      }

      const value = field.trim === false ? rawValue : rawValue.trim();
      if (!field.allowEmpty && value.length === 0) {
        return {
          ok: false,
          error: makeError(
            name,
            "MISSING_REQUIRED",
            `Argument '${name}' must not be empty.`,
          ),
        };
      }
      if (field.minLength !== undefined && value.length < field.minLength) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must have length >= ${field.minLength}.`,
          ),
        };
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return {
          ok: false,
          error: makeError(
            name,
            "OUT_OF_RANGE",
            `Argument '${name}' must have length <= ${field.maxLength}.`,
          ),
        };
      }
      if (field.pattern !== undefined && !field.pattern.test(value)) {
        return {
          ok: false,
          error: makeError(
            name,
            "VALIDATION_FAILED",
            `Argument '${name}' does not match required format.`,
          ),
        };
      }
      return { ok: true, value };
    }
  }
}

interface SchemaIndex {
  readonly byName: ReadonlyMap<string, CommandArgFieldSchema>;
  readonly byPositional: ReadonlyMap<number, CommandArgFieldSchema>;
  readonly byLongFlag: ReadonlyMap<string, CommandArgFieldSchema>;
  readonly byShortFlag: ReadonlyMap<string, CommandArgFieldSchema>;
}

function buildSchemaIndex(
  fields: readonly CommandArgFieldSchema[],
): SchemaIndex {
  const byName = new Map<string, CommandArgFieldSchema>();
  const byPositional = new Map<number, CommandArgFieldSchema>();
  const byLongFlag = new Map<string, CommandArgFieldSchema>();
  const byShortFlag = new Map<string, CommandArgFieldSchema>();

  for (const field of fields) {
    byName.set(field.name, field);
    if (field.positionalIndex !== undefined) {
      byPositional.set(field.positionalIndex, field);
    }
    if (field.flag !== undefined) {
      byLongFlag.set(field.flag.toLowerCase(), field);
    }
    if (field.aliases !== undefined) {
      for (const alias of field.aliases) {
        byLongFlag.set(alias.toLowerCase(), field);
      }
    }
    if (field.shortFlag !== undefined) {
      byShortFlag.set(field.shortFlag, field);
    }
  }

  return { byName, byPositional, byLongFlag, byShortFlag };
}

function finalizeValidatedArgs(
  fields: readonly CommandArgFieldSchema[],
  assigned: Map<string, unknown>,
  errors: CommandValidationError[],
  validateArgs?: CommandSchemaValidator,
):
  | { readonly ok: true; readonly args: Readonly<Record<string, unknown>> }
  | {
      readonly ok: false;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    } {
  for (const field of fields) {
    if (assigned.has(field.name)) {
      continue;
    }
    if (field.defaultValue !== undefined) {
      assigned.set(
        field.name,
        Array.isArray(field.defaultValue)
          ? [...(field.defaultValue as readonly string[])]
          : field.defaultValue,
      );
      continue;
    }
    if (field.required) {
      errors.push(
        makeError(
          field.name,
          "MISSING_REQUIRED",
          `Missing required argument '${field.name}'.`,
        ),
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, message: summarizeErrors(errors) };
  }

  const record: Record<string, unknown> = {};
  for (const [key, val] of assigned.entries()) {
    if (isForbiddenKey(key)) {
      const err = makeError(
        key,
        "VALIDATION_FAILED",
        `Forbidden argument key '${key}'.`,
      );
      return { ok: false, errors: [err], message: err.message };
    }
    setSafeOwnProperty(record, key, val);
  }

  if (validateArgs !== undefined) {
    const customErrors = validateArgs(record);
    if (customErrors.length > 0) {
      return {
        ok: false,
        errors: customErrors,
        message: summarizeErrors(customErrors),
      };
    }
  }

  return { ok: true, args: Object.freeze(record) };
}

/**
 * Validates structured GUI / Command Palette argument objects against a closed
 * `CommandArgFieldSchema` list. Rejects unknown fields and missing required fields.
 *
 * Time Complexity: O(F + K), where F is schema fields and K is supplied entries.
 * Space Complexity: O(F).
 *
 * @param fields Closed argument schema fields.
 * @param rawArgs Caller-supplied structured argument record.
 * @param validateArgs Optional cross-field validator hook.
 * @returns Frozen validated argument object or field-level validation errors.
 */
export function validateStructuredCommandArgs(
  fields: readonly CommandArgFieldSchema[],
  rawArgs: Readonly<Record<string, unknown>> | undefined,
  validateArgs?: CommandSchemaValidator,
):
  | { readonly ok: true; readonly args: Readonly<Record<string, unknown>> }
  | {
      readonly ok: false;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    } {
  const index = buildSchemaIndex(fields);
  const assigned = new Map<string, unknown>();
  const errors: CommandValidationError[] = [];

  if (rawArgs !== undefined) {
    for (const key of Object.getOwnPropertyNames(rawArgs)) {
      if (!Object.hasOwn(rawArgs, key)) {
        continue;
      }
      if (isForbiddenKey(key)) {
        errors.push(
          makeError(
            key,
            "VALIDATION_FAILED",
            `Forbidden argument key '${key}'.`,
          ),
        );
        continue;
      }
      const rawVal: unknown = Object.getOwnPropertyDescriptor(
        rawArgs,
        key,
      )?.value;
      if (rawVal === undefined) {
        continue;
      }
      const field =
        index.byName.get(key) ?? index.byLongFlag.get(key.toLowerCase());
      if (field === undefined) {
        errors.push(
          makeError(key, "UNKNOWN_FLAG", `Unknown command argument '${key}'.`),
        );
        continue;
      }
      if (assigned.has(field.name)) {
        errors.push(
          makeError(
            field.name,
            "DUPLICATE_ARGUMENT",
            `Argument '${field.name}' was supplied multiple times.`,
          ),
        );
        continue;
      }

      if (field.multiple) {
        const items = Array.isArray(rawVal) ? rawVal : [rawVal];
        const coercedList: (string | number | boolean)[] = [];
        for (const item of items) {
          const coerced = coerceAndValidateScalar(item, field, false);
          if (!coerced.ok) {
            errors.push(coerced.error);
          } else {
            coercedList.push(coerced.value);
          }
        }
        assigned.set(field.name, Object.freeze(coercedList));
        continue;
      }

      const coerced = coerceAndValidateScalar(rawVal, field, false);
      if (!coerced.ok) {
        errors.push(coerced.error);
        continue;
      }
      assigned.set(field.name, coerced.value);
    }
  }

  return finalizeValidatedArgs(fields, assigned, errors, validateArgs);
}

/**
 * Parses and validates tokenized slash arguments against a closed schema,
 * matching positional indices and `--flag` / `-f` options deterministically.
 *
 * Time Complexity: O(T + F), where T is token count and F is schema fields.
 * Space Complexity: O(T + F).
 *
 * @param fields Closed argument schema fields.
 * @param tokens Token stream after command (and optional subcommand).
 * @param validateArgs Optional cross-field validator hook.
 * @returns Validated argument record, extracted positionals/flags, or validation errors.
 */
export function parseTokensWithSchema(
  fields: readonly CommandArgFieldSchema[],
  tokens: readonly ParsedSlashToken[],
  validateArgs?: CommandSchemaValidator,
):
  | {
      readonly ok: true;
      readonly args: Readonly<Record<string, unknown>>;
      readonly positionals: readonly string[];
      readonly flags: Readonly<
        Record<string, string | boolean | readonly string[]>
      >;
    }
  | {
      readonly ok: false;
      readonly errors: readonly CommandValidationError[];
      readonly message: string;
    } {
  const index = buildSchemaIndex(fields);
  const assigned = new Map<string, unknown>();
  const errors: CommandValidationError[] = [];
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | readonly string[]> = {};
  let positionalCursor = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind === "positional") {
      positionals.push(token.value);
      const field = index.byPositional.get(positionalCursor);
      positionalCursor += 1;
      if (field === undefined) {
        errors.push(
          makeError(
            `positional[${positionalCursor - 1}]`,
            "UNEXPECTED_POSITIONAL",
            `Unexpected positional argument '${token.value}'.`,
          ),
        );
        continue;
      }
      if (assigned.has(field.name)) {
        errors.push(
          makeError(
            field.name,
            "DUPLICATE_ARGUMENT",
            `Argument '${field.name}' was supplied as both positional and flag.`,
          ),
        );
        continue;
      }
      const coerced = coerceAndValidateScalar(token.value, field, true);
      if (!coerced.ok) {
        errors.push(coerced.error);
        continue;
      }
      assigned.set(
        field.name,
        field.multiple ? Object.freeze([coerced.value]) : coerced.value,
      );
      continue;
    }

    const flagDisplay = token.isShort ? `-${token.name}` : `--${token.name}`;
    if (isForbiddenKey(token.name)) {
      errors.push(
        makeError(
          flagDisplay,
          "VALIDATION_FAILED",
          `Forbidden flag '${flagDisplay}'.`,
        ),
      );
      continue;
    }

    const field = token.isShort
      ? index.byShortFlag.get(token.name)
      : index.byLongFlag.get(token.name.toLowerCase());

    if (field === undefined) {
      errors.push(
        makeError(
          flagDisplay,
          "UNKNOWN_FLAG",
          `Unknown flag '${flagDisplay}'.`,
        ),
      );
      continue;
    }

    if (token.negated) {
      if (field.type !== "boolean") {
        errors.push(
          makeError(
            field.name,
            "INVALID_TYPE",
            `Flag '--no-${token.name}' is only valid for boolean arguments.`,
          ),
        );
        continue;
      }
      if (assigned.has(field.name)) {
        errors.push(
          makeError(
            field.name,
            "DUPLICATE_ARGUMENT",
            `Flag '${flagDisplay}' was supplied multiple times.`,
          ),
        );
        continue;
      }
      assigned.set(field.name, false);
      appendRawFlag(flags, field.flag ?? field.name, false);
      continue;
    }

    if (field.type === "boolean") {
      if (assigned.has(field.name)) {
        errors.push(
          makeError(
            field.name,
            "DUPLICATE_ARGUMENT",
            `Flag '${flagDisplay}' was supplied multiple times.`,
          ),
        );
        continue;
      }
      if (token.inlineValue !== undefined) {
        const coerced = parseBooleanLiteral(token.inlineValue, field.name);
        if (!coerced.ok) {
          errors.push(coerced.error);
          continue;
        }
        assigned.set(field.name, coerced.value);
        appendRawFlag(flags, field.flag ?? field.name, coerced.value);
      } else {
        assigned.set(field.name, true);
        appendRawFlag(flags, field.flag ?? field.name, true);
      }
      continue;
    }

    // Non-boolean flag consumes `inlineValue` or the immediately following token.
    let rawValue = token.inlineValue;
    if (rawValue === undefined) {
      const next = tokens[i + 1];
      if (next === undefined || next.kind !== "positional") {
        errors.push(
          makeError(
            field.name,
            "MISSING_REQUIRED",
            `Flag '${flagDisplay}' requires a value.`,
          ),
        );
        continue;
      }
      rawValue = next.value;
      i += 1;
    }

    const coerced = coerceAndValidateScalar(rawValue, field, true);
    if (!coerced.ok) {
      errors.push(coerced.error);
      continue;
    }

    if (field.multiple) {
      const prev =
        (assigned.get(field.name) as readonly unknown[] | undefined) ?? [];
      assigned.set(field.name, Object.freeze([...prev, coerced.value]));
      appendRawFlag(flags, field.flag ?? field.name, String(rawValue));
      continue;
    }

    if (assigned.has(field.name)) {
      errors.push(
        makeError(
          field.name,
          "DUPLICATE_ARGUMENT",
          `Flag '${flagDisplay}' was supplied multiple times.`,
        ),
      );
      continue;
    }

    assigned.set(field.name, coerced.value);
    appendRawFlag(flags, field.flag ?? field.name, String(rawValue));
  }

  const finalized = finalizeValidatedArgs(
    fields,
    assigned,
    errors,
    validateArgs,
  );
  if (!finalized.ok) {
    return finalized;
  }

  return {
    ok: true,
    args: finalized.args,
    positionals: Object.freeze(positionals),
    flags: Object.freeze(flags),
  };
}
