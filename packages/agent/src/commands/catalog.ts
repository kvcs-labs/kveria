import {
  isForbiddenKey,
  parseTokensWithSchema,
  tokenizeSlashCommand,
  validateStructuredCommandArgs,
} from "./parser.ts";
import type {
  CommandArgFieldSchema,
  CommandAutocompleteSuggestion,
  CommandCategory,
  CommandDefinition,
  CommandDefinitionMetadata,
  CommandExecutionMeta,
  CommandExecutionOutcome,
  CommandHandler,
  CommandInvocationInput,
  CommandPaletteDescriptor,
  CommandSchemaValidator,
  CommandSubcommandDefinition,
  CommandSurface,
  CommandValidationError,
  CommandValidationErrorCode,
  CommandValidationResult,
  CoreCommandContext,
  CoreCommandResult,
  ParseSlashCommandResult,
} from "./types.ts";

const IDENTIFIER_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const SHORT_FLAG_PATTERN = /^[a-zA-Z]$/;

/** Error thrown inside a validated command handler to report a structured execution failure. */
export class CommandExecutionError extends Error {
  /** Machine-readable classification reported in `CommandExecutionOutcome`. */
  readonly code: CommandValidationErrorCode;
  /** Logical field or argument name associated with the error. */
  readonly field: string;

  /**
   * Constructs a structured `CommandExecutionError`.
   *
   * @param message Human-readable error message.
   * @param code Validation/execution error code (default `"VALIDATION_FAILED"`).
   * @param field Associated field or context key (default `"execution"`).
   */
  constructor(
    message: string,
    code: CommandValidationErrorCode = "VALIDATION_FAILED",
    field = "execution",
  ) {
    super(message);
    this.name = "CommandExecutionError";
    this.code = code;
    this.field = field;
  }
}

interface ResolvedTarget<TContext, TResult> {
  readonly command: CommandDefinition<TContext, TResult>;
  readonly invokedName: string;
  readonly subcommand?: CommandSubcommandDefinition<TContext, TResult>;
  readonly surfaces: readonly CommandSurface[];
  readonly mutatesDiskFiles: boolean;
  readonly argsSchema: readonly CommandArgFieldSchema[];
  readonly validateArgs?: CommandSchemaValidator;
  readonly handler: CommandHandler<TContext, TResult>;
}

function makeError(
  field: string,
  code: CommandValidationErrorCode,
  message: string,
): CommandValidationError {
  return { field, code, message };
}

function validateIdentifier(value: string, label: string): string {
  const trimmed = value.trim();
  if (isForbiddenKey(trimmed)) {
    throw new Error(`Forbidden ${label} '${value}'.`);
  }
  if (!IDENTIFIER_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid ${label} '${value}': must match ${IDENTIFIER_PATTERN.source}.`,
    );
  }
  return trimmed;
}

function validateFieldSchemas(
  fields: readonly CommandArgFieldSchema[],
  ownerLabel: string,
): void {
  const seenNames = new Set<string>();
  const seenPositional = new Set<number>();
  const seenLongFlags = new Set<string>();
  const seenShortFlags = new Set<string>();

  for (const field of fields) {
    const fieldName = field.name.trim();
    if (fieldName.length === 0) {
      throw new Error(`${ownerLabel}: argument field name must be non-empty.`);
    }
    if (isForbiddenKey(fieldName)) {
      throw new Error(
        `${ownerLabel}: forbidden argument field '${fieldName}'.`,
      );
    }
    if (seenNames.has(fieldName)) {
      throw new Error(
        `${ownerLabel}: duplicate argument field '${fieldName}'.`,
      );
    }
    seenNames.add(fieldName);

    if (field.positionalIndex !== undefined) {
      if (
        !Number.isInteger(field.positionalIndex) ||
        field.positionalIndex < 0
      ) {
        throw new Error(
          `${ownerLabel}.${fieldName}: positionalIndex must be a non-negative integer.`,
        );
      }
      if (seenPositional.has(field.positionalIndex)) {
        throw new Error(
          `${ownerLabel}.${fieldName}: duplicate positionalIndex ${field.positionalIndex}.`,
        );
      }
      seenPositional.add(field.positionalIndex);
    }

    if (field.flag !== undefined) {
      const flagName = validateIdentifier(
        field.flag,
        `${ownerLabel}.${fieldName}.flag`,
      ).toLowerCase();
      if (isForbiddenKey(flagName)) {
        throw new Error(
          `${ownerLabel}.${fieldName}: forbidden flag '--${flagName}'.`,
        );
      }
      if (seenLongFlags.has(flagName)) {
        throw new Error(
          `${ownerLabel}.${fieldName}: duplicate flag '--${flagName}'.`,
        );
      }
      seenLongFlags.add(flagName);
    }

    if (field.aliases !== undefined) {
      for (const alias of field.aliases) {
        const aliasName = validateIdentifier(
          alias,
          `${ownerLabel}.${fieldName}.alias`,
        ).toLowerCase();
        if (isForbiddenKey(aliasName)) {
          throw new Error(
            `${ownerLabel}.${fieldName}: forbidden flag alias '--${aliasName}'.`,
          );
        }
        if (seenLongFlags.has(aliasName)) {
          throw new Error(
            `${ownerLabel}.${fieldName}: duplicate flag alias '--${aliasName}'.`,
          );
        }
        seenLongFlags.add(aliasName);
      }
    }

    if (field.shortFlag !== undefined) {
      if (!SHORT_FLAG_PATTERN.test(field.shortFlag)) {
        throw new Error(
          `${ownerLabel}.${fieldName}: shortFlag must be a single ASCII letter.`,
        );
      }
      if (seenShortFlags.has(field.shortFlag)) {
        throw new Error(
          `${ownerLabel}.${fieldName}: duplicate shortFlag '-${field.shortFlag}'.`,
        );
      }
      seenShortFlags.add(field.shortFlag);
    }

    if (field.type === "enum") {
      if (field.values === undefined || field.values.length === 0) {
        throw new Error(
          `${ownerLabel}.${fieldName}: enum field must declare non-empty values.`,
        );
      }
    }

    if (
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    ) {
      throw new Error(
        `${ownerLabel}.${fieldName}: min (${field.min}) cannot exceed max (${field.max}).`,
      );
    }

    if (
      field.minLength !== undefined &&
      field.maxLength !== undefined &&
      field.minLength > field.maxLength
    ) {
      throw new Error(
        `${ownerLabel}.${fieldName}: minLength (${field.minLength}) cannot exceed maxLength (${field.maxLength}).`,
      );
    }
  }
}

function formatArgSignature(field: CommandArgFieldSchema): string {
  if (field.positionalIndex !== undefined) {
    const token = field.placeholder ?? field.name;
    return field.required ? `<${token}>` : `[${token}]`;
  }
  const flagName = field.flag ?? field.name;
  if (field.type === "boolean") {
    return `[--${flagName}]`;
  }
  const valueHint = field.placeholder ?? field.type;
  return field.required
    ? `--${flagName} <${valueHint}>`
    : `[--${flagName} <${valueHint}>]`;
}

function buildUsageString<TContext, TResult>(
  def: CommandDefinition<TContext, TResult>,
): string {
  if (def.usage !== undefined && def.usage.trim().length > 0) {
    return def.usage;
  }
  if (def.subcommands !== undefined && def.subcommands.length > 0) {
    const subNames = def.subcommands.map((sub) => sub.name).join("|");
    return `/${def.name} <${subNames}>`;
  }
  const argSig = (def.args ?? []).map(formatArgSignature).join(" ");
  return argSig.length > 0 ? `/${def.name} ${argSig}` : `/${def.name}`;
}

function buildSubcommandUsage<TContext, TResult>(
  commandName: string,
  sub: CommandSubcommandDefinition<TContext, TResult>,
): string {
  const argSig = sub.args.map(formatArgSignature).join(" ");
  return argSig.length > 0
    ? `/${commandName} ${sub.name} ${argSig}`
    : `/${commandName} ${sub.name}`;
}

function toMetadata<TContext, TResult>(
  def: CommandDefinition<TContext, TResult>,
): CommandDefinitionMetadata {
  return {
    name: def.name,
    aliases: [...(def.aliases ?? [])],
    description: def.description,
    category: def.category,
    surfaces: [...def.surfaces],
    mutatesDiskFiles: def.mutatesDiskFiles,
    usage: buildUsageString(def),
    examples: [...(def.examples ?? [])],
    defaultSubcommand: def.defaultSubcommand,
    args: [...(def.args ?? [])],
    subcommands: (def.subcommands ?? []).map((sub) => ({
      name: sub.name,
      aliases: [...(sub.aliases ?? [])],
      description: sub.description,
      surfaces: [...(sub.surfaces ?? def.surfaces)],
      mutatesDiskFiles: sub.mutatesDiskFiles ?? def.mutatesDiskFiles,
      args: [...sub.args],
    })),
  };
}

function titleCaseWord(word: string): string {
  if (word.length === 0) {
    return word;
  }
  return word[0]!.toUpperCase() + word.slice(1);
}

/**
 * Schema-validated Command Catalog shared across Desktop Chat `/` slash menu,
 * Desktop Command Palette (`Ctrl+K`), and CLI `kveria chat`.
 *
 * Ensures every command is registered with a closed argument schema, explicit
 * surface visibility, and an explicit `mutatesDiskFiles` guarantee, and validates
 * inputs before any handler is executed.
 */
export class CommandCatalog<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
> {
  private readonly commands = new Map<
    string,
    CommandDefinition<TContext, TResult>
  >();
  private readonly aliases = new Map<string, string>();

  /**
   * Registers a single command definition after validating its closed schema
   * and checking for command/alias collisions.
   *
   * Time Complexity: O(S * F), where S is subcommands and F is schema fields.
   * Space Complexity: O(S * F).
   *
   * @param definition Command definition to register.
   * @returns This `CommandCatalog` instance for chaining.
   * @throws {Error} If the command name, alias, subcommand, or argument schema is invalid.
   */
  register<TCmdContext = TContext, TCmdResult = TResult>(
    definition: CommandDefinition<TCmdContext, TCmdResult>,
  ): this {
    const rawName = definition.name.startsWith("/")
      ? definition.name.slice(1)
      : definition.name;
    if (isForbiddenKey(rawName)) {
      throw new Error(`Forbidden command name '/${rawName}'.`);
    }
    const canonicalName = validateIdentifier(rawName, "command.name");
    const canonicalKey = canonicalName.toLowerCase();

    if (this.commands.has(canonicalKey) || this.aliases.has(canonicalKey)) {
      throw new Error(
        `Command '/${canonicalName}' collides with an existing command or alias.`,
      );
    }

    if (definition.surfaces.length === 0) {
      throw new Error(
        `Command '/${canonicalName}' must declare at least one visibility surface.`,
      );
    }

    const aliasNames: string[] = [];
    for (const rawAlias of definition.aliases ?? []) {
      const cleanAlias = rawAlias.startsWith("/")
        ? rawAlias.slice(1)
        : rawAlias;
      const validAlias = validateIdentifier(
        cleanAlias,
        `command('${canonicalName}').alias`,
      );
      const aliasKey = validAlias.toLowerCase();
      if (
        aliasKey === canonicalKey ||
        this.commands.has(aliasKey) ||
        this.aliases.has(aliasKey)
      ) {
        throw new Error(
          `Command alias '/${validAlias}' for '/${canonicalName}' collides with an existing command or alias.`,
        );
      }
      aliasNames.push(validAlias);
    }

    const subcommands = definition.subcommands ?? [];
    if (subcommands.length > 0) {
      const seenSubKeys = new Set<string>();
      const normalizedSubs: CommandSubcommandDefinition<TContext, TResult>[] =
        [];
      for (const sub of subcommands) {
        const subName = validateIdentifier(
          sub.name,
          `command('${canonicalName}').subcommand.name`,
        );
        const subKey = subName.toLowerCase();
        if (seenSubKeys.has(subKey)) {
          throw new Error(
            `Duplicate subcommand '${subName}' on '/${canonicalName}'.`,
          );
        }
        seenSubKeys.add(subKey);
        const subAliases: string[] = [];
        for (const subAlias of sub.aliases ?? []) {
          const validSubAlias = validateIdentifier(
            subAlias,
            `command('${canonicalName}').subcommand('${subName}').alias`,
          );
          const subAliasKey = validSubAlias.toLowerCase();
          if (seenSubKeys.has(subAliasKey)) {
            throw new Error(
              `Duplicate subcommand alias '${validSubAlias}' on '/${canonicalName}'.`,
            );
          }
          seenSubKeys.add(subAliasKey);
          subAliases.push(validSubAlias);
        }
        validateFieldSchemas(sub.args, `/${canonicalName} ${subName}`);
        normalizedSubs.push({
          ...(sub as unknown as CommandSubcommandDefinition<TContext, TResult>),
          name: subName,
          aliases: subAliases,
        });
      }

      if (definition.defaultSubcommand !== undefined) {
        const match = normalizedSubs.find(
          (sub) =>
            sub.name.toLowerCase() ===
            definition.defaultSubcommand!.toLowerCase(),
        );
        if (match === undefined) {
          throw new Error(
            `Default subcommand '${definition.defaultSubcommand}' does not exist on '/${canonicalName}'.`,
          );
        }
      }

      const stored: CommandDefinition<TContext, TResult> = {
        ...(definition as unknown as CommandDefinition<TContext, TResult>),
        name: canonicalName,
        aliases: aliasNames,
        subcommands: normalizedSubs,
      };
      this.commands.set(canonicalKey, stored);
      for (const aliasName of aliasNames) {
        this.aliases.set(aliasName.toLowerCase(), canonicalKey);
      }
      return this;
    }

    if (definition.handler === undefined) {
      throw new Error(
        `Command '/${canonicalName}' must define either 'subcommands' or a 'handler'.`,
      );
    }

    const argsSchema = definition.args ?? [];
    validateFieldSchemas(argsSchema, `/${canonicalName}`);

    const stored: CommandDefinition<TContext, TResult> = {
      ...(definition as unknown as CommandDefinition<TContext, TResult>),
      name: canonicalName,
      aliases: aliasNames,
      args: argsSchema,
    };
    this.commands.set(canonicalKey, stored);
    for (const aliasName of aliasNames) {
      this.aliases.set(aliasName.toLowerCase(), canonicalKey);
    }
    return this;
  }

  /**
   * Registers multiple command definitions in order.
   *
   * @param definitions Ordered array of command definitions.
   * @returns This `CommandCatalog` instance for chaining.
   */
  registerMany(
    definitions: readonly CommandDefinition<TContext, TResult>[],
  ): this {
    for (const def of definitions) {
      this.register(def);
    }
    return this;
  }

  /**
   * Removes a registered command (and its aliases) by canonical name or alias.
   *
   * @param nameOrAlias Command name or alias (with or without leading `/`).
   * @returns `true` if a command was removed, `false` otherwise.
   */
  unregister(nameOrAlias: string): boolean {
    const key = this.resolveCommandKey(nameOrAlias);
    if (key === undefined) {
      return false;
    }
    const existing = this.commands.get(key);
    this.commands.delete(key);
    if (existing !== undefined) {
      for (const alias of existing.aliases ?? []) {
        this.aliases.delete(alias.toLowerCase());
      }
    }
    return true;
  }

  /**
   * Checks whether a command name or alias exists in the catalog and is
   * optionally visible on `surface`.
   *
   * @param nameOrAlias Command name or alias (with or without leading `/`).
   * @param surface Optional surface visibility check.
   * @returns `true` if registered (and visible on `surface`).
   */
  has(nameOrAlias: string, surface?: CommandSurface): boolean {
    const key = this.resolveCommandKey(nameOrAlias);
    if (key === undefined) {
      return false;
    }
    const def = this.commands.get(key);
    if (def === undefined) {
      return false;
    }
    if (surface === undefined) {
      return true;
    }
    return def.surfaces.includes(surface);
  }

  /**
   * Returns read-only metadata for a registered command by canonical name or alias.
   *
   * @param nameOrAlias Command name or alias (with or without leading `/`).
   * @returns Command metadata snapshot or `undefined`.
   */
  get(nameOrAlias: string): CommandDefinitionMetadata | undefined {
    const key = this.resolveCommandKey(nameOrAlias);
    if (key === undefined) {
      return undefined;
    }
    const def = this.commands.get(key);
    return def === undefined ? undefined : toMetadata(def);
  }

  /**
   * Lists registered commands, optionally filtered by `surface` or `category`.
   *
   * @param options Optional surface and category filters.
   * @returns Sorted read-only metadata descriptors.
   */
  list(options?: {
    readonly surface?: CommandSurface;
    readonly category?: CommandCategory;
  }): readonly CommandDefinitionMetadata[] {
    const results: CommandDefinitionMetadata[] = [];
    for (const def of this.commands.values()) {
      if (
        options?.surface !== undefined &&
        !def.surfaces.includes(options.surface)
      ) {
        continue;
      }
      if (
        options?.category !== undefined &&
        def.category !== options.category
      ) {
        continue;
      }
      results.push(toMetadata(def));
    }
    results.sort((a, b) => a.name.localeCompare(b.name));
    return results;
  }

  /**
   * Produces autocomplete suggestions for Desktop Chat `/` and CLI `kveria chat`.
   * When the user has typed a command followed by whitespace (e.g. `"/session "`),
   * matching subcommands are suggested instead of top-level commands.
   *
   * Time Complexity: O(C * S), where C is command count and S is subcommand count.
   * Space Complexity: O(C * S).
   *
   * @param query Partial input string (e.g. `"/"`, `"/ses"`, `"/session c"`).
   * @param options Optional surface filter and result limit.
   * @returns Ranked `CommandAutocompleteSuggestion` entries.
   */
  autocomplete(
    query: string,
    options?: {
      readonly surface?: CommandSurface;
      readonly limit?: number;
    },
  ): readonly CommandAutocompleteSuggestion[] {
    const surface = options?.surface;
    const limit = options?.limit ?? 50;
    const raw = query.trimStart();
    const withoutSlash = raw.startsWith("/") ? raw.slice(1) : raw;

    // If user typed `<command> <partialSubcommand>`, suggest subcommands when available.
    const firstSpaceIdx = withoutSlash.search(/\s/);
    if (firstSpaceIdx > 0) {
      const cmdToken = withoutSlash.slice(0, firstSpaceIdx);
      if (/^[a-zA-Z0-9_-]+$/.test(cmdToken)) {
        const subQuery = withoutSlash
          .slice(firstSpaceIdx + 1)
          .trim()
          .toLowerCase();
        const key = this.resolveCommandKey(cmdToken);
        const def = key !== undefined ? this.commands.get(key) : undefined;
        if (
          def !== undefined &&
          def.subcommands !== undefined &&
          def.subcommands.length > 0 &&
          (surface === undefined || def.surfaces.includes(surface))
        ) {
          const subEntries: {
            readonly score: number;
            readonly suggestion: CommandAutocompleteSuggestion;
          }[] = [];

          for (const sub of def.subcommands) {
            const subSurfaces = sub.surfaces ?? def.surfaces;
            if (surface !== undefined && !subSurfaces.includes(surface)) {
              continue;
            }
            const subLower = sub.name.toLowerCase();
            const aliasHit = (sub.aliases ?? []).some((a) =>
              a.toLowerCase().startsWith(subQuery),
            );
            let score: number;
            if (subQuery.length === 0) {
              score = 1;
            } else if (subLower.startsWith(subQuery) || aliasHit) {
              score = 3;
            } else if (
              subQuery.length >= 3 &&
              (subLower.includes(subQuery) ||
                sub.description.toLowerCase().includes(subQuery))
            ) {
              score = 2;
            } else {
              continue;
            }
            subEntries.push({
              score,
              suggestion: {
                insertText: `/${def.name} ${sub.name}`,
                commandName: def.name,
                subcommand: sub.name,
                label: `/${def.name} ${sub.name}`,
                description: sub.description,
                usage: buildSubcommandUsage(def.name, sub),
                category: def.category,
                surfaces: [...subSurfaces],
                aliases: [...(sub.aliases ?? [])],
                args: [...sub.args],
              },
            });
          }

          subEntries.sort(
            (a, b) =>
              b.score - a.score ||
              a.suggestion.label.localeCompare(b.suggestion.label),
          );
          return subEntries.slice(0, limit).map((e) => e.suggestion);
        }
      }
    }

    const q = withoutSlash.trim().toLowerCase();
    const ranked: {
      readonly score: number;
      readonly suggestion: CommandAutocompleteSuggestion;
    }[] = [];

    for (const def of this.commands.values()) {
      if (surface !== undefined && !def.surfaces.includes(surface)) {
        continue;
      }
      const lowerName = def.name.toLowerCase();
      const aliasMatches = (def.aliases ?? []).some((a) =>
        a.toLowerCase().startsWith(q),
      );
      let score: number;
      if (q.length === 0) {
        score = 1;
      } else if (lowerName.startsWith(q) || aliasMatches) {
        score = 3;
      } else if (
        q.length >= 3 &&
        (lowerName.includes(q) || def.description.toLowerCase().includes(q))
      ) {
        score = 2;
      } else {
        continue;
      }

      ranked.push({
        score,
        suggestion: {
          insertText: `/${def.name}`,
          commandName: def.name,
          label: `/${def.name}`,
          description: def.description,
          usage: buildUsageString(def),
          category: def.category,
          surfaces: [...def.surfaces],
          aliases: [...(def.aliases ?? [])],
          args: [...(def.args ?? [])],
        },
      });
    }

    ranked.sort(
      (a, b) =>
        b.score - a.score ||
        a.suggestion.commandName.localeCompare(b.suggestion.commandName),
    );
    return ranked.slice(0, limit).map((e) => e.suggestion);
  }

  /**
   * Projects registered commands into structured descriptors for Desktop Command
   * Palette (`Ctrl+K`), expanding subcommands into individually selectable actions.
   *
   * @param surface Target surface filter (defaults to `"palette"`).
   * @returns Ordered `CommandPaletteDescriptor` items.
   */
  toCommandPaletteDescriptors(
    surface: CommandSurface = "palette",
  ): readonly CommandPaletteDescriptor[] {
    const descriptors: CommandPaletteDescriptor[] = [];

    for (const def of this.commands.values()) {
      if (!def.surfaces.includes(surface)) {
        continue;
      }

      if (def.subcommands !== undefined && def.subcommands.length > 0) {
        for (const sub of def.subcommands) {
          const subSurfaces = sub.surfaces ?? def.surfaces;
          if (!subSurfaces.includes(surface)) {
            continue;
          }
          descriptors.push({
            id: `${def.name}:${sub.name}`,
            command: `/${def.name} ${sub.name}`,
            commandName: def.name,
            subcommand: sub.name,
            label: `${titleCaseWord(def.name)}: ${titleCaseWord(sub.name)}`,
            description: sub.description,
            category: def.category,
            keywords: [
              def.name,
              sub.name,
              ...(def.aliases ?? []),
              ...(sub.aliases ?? []),
              def.category,
              sub.description,
            ]
              .join(" ")
              .toLowerCase(),
            surfaces: [...subSurfaces],
            mutatesDiskFiles: sub.mutatesDiskFiles ?? def.mutatesDiskFiles,
            requiresArgs: sub.args.some((field) => field.required === true),
            args: [...sub.args],
          });
        }
        continue;
      }

      const args = def.args ?? [];
      descriptors.push({
        id: def.name,
        command: `/${def.name}`,
        commandName: def.name,
        label: titleCaseWord(def.name),
        description: def.description,
        category: def.category,
        keywords: [
          def.name,
          ...(def.aliases ?? []),
          def.category,
          def.description,
        ]
          .join(" ")
          .toLowerCase(),
        surfaces: [...def.surfaces],
        mutatesDiskFiles: def.mutatesDiskFiles,
        requiresArgs: args.some((field) => field.required === true),
        args: [...args],
      });
    }

    descriptors.sort((a, b) => a.id.localeCompare(b.id));
    return descriptors;
  }

  /**
   * Parses and validates a raw slash command input string against this catalog's
   * closed schemas and surface visibility rules.
   *
   * @param input Raw slash command string (for example `"/fork 2 --title \"Alt\""`).
   * @param surface Optional calling surface visibility constraint.
   * @returns Validated command dispatch metadata + typed args, or structured errors.
   */
  parse(input: string, surface?: CommandSurface): ParseSlashCommandResult {
    const tokenized = tokenizeSlashCommand(input);
    if (!tokenized.ok) {
      return {
        ok: false,
        errors: tokenized.errors,
        message: tokenized.message,
      };
    }

    const commandKey = this.resolveCommandKey(tokenized.commandName);
    if (commandKey === undefined) {
      const err = makeError(
        "command",
        "UNKNOWN_COMMAND",
        `Unknown command '/${tokenized.commandName}'.`,
      );
      return {
        ok: false,
        commandName: tokenized.commandName,
        errors: [err],
        message: err.message,
      };
    }

    const command = this.commands.get(commandKey)!;
    if (surface !== undefined && !command.surfaces.includes(surface)) {
      const err = makeError(
        "surface",
        "VALIDATION_FAILED",
        `Command '/${command.name}' is not available on surface '${surface}'.`,
      );
      return {
        ok: false,
        commandName: command.name,
        errors: [err],
        message: err.message,
      };
    }

    let subcommand: CommandSubcommandDefinition<TContext, TResult> | undefined;
    let argTokens = tokenized.tokens;

    if (command.subcommands !== undefined && command.subcommands.length > 0) {
      const firstToken = tokenized.tokens[0];
      if (firstToken !== undefined && firstToken.kind === "positional") {
        const subMatch = this.resolveSubcommand(command, firstToken.value);
        if (subMatch === undefined) {
          const available = command.subcommands.map((s) => s.name).join(", ");
          const err = makeError(
            "subcommand",
            "UNKNOWN_SUBCOMMAND",
            `Unknown subcommand '${firstToken.value}' for '/${command.name}'. Expected one of: ${available}.`,
          );
          return {
            ok: false,
            commandName: command.name,
            subcommand: firstToken.value,
            errors: [err],
            message: err.message,
          };
        }
        subcommand = subMatch;
        argTokens = tokenized.tokens.slice(1);
      } else if (command.defaultSubcommand !== undefined) {
        subcommand = this.resolveSubcommand(command, command.defaultSubcommand);
      } else {
        const available = command.subcommands.map((s) => s.name).join(", ");
        const err = makeError(
          "subcommand",
          "MISSING_SUBCOMMAND",
          `Command '/${command.name}' requires a subcommand (${available}).`,
        );
        return {
          ok: false,
          commandName: command.name,
          errors: [err],
          message: err.message,
        };
      }

      if (
        surface !== undefined &&
        subcommand !== undefined &&
        subcommand.surfaces !== undefined &&
        !subcommand.surfaces.includes(surface)
      ) {
        const err = makeError(
          "surface",
          "VALIDATION_FAILED",
          `Subcommand '/${command.name} ${subcommand.name}' is not available on surface '${surface}'.`,
        );
        return {
          ok: false,
          commandName: command.name,
          subcommand: subcommand.name,
          errors: [err],
          message: err.message,
        };
      }
    }

    const schema = subcommand?.args ?? command.args ?? [];
    const validateArgs = subcommand?.validateArgs ?? command.validateArgs;
    const parsedArgs = parseTokensWithSchema(schema, argTokens, validateArgs);
    if (!parsedArgs.ok) {
      return {
        ok: false,
        commandName: command.name,
        subcommand: subcommand?.name,
        errors: parsedArgs.errors,
        message: parsedArgs.message,
      };
    }

    return {
      ok: true,
      commandName: command.name,
      invokedName: tokenized.commandName,
      subcommand: subcommand?.name,
      args: parsedArgs.args,
      positionals: parsedArgs.positionals,
      flags: parsedArgs.flags,
    };
  }

  /**
   * Validates a structured GUI / Command Palette invocation payload against
   * the closed command schema without running the handler.
   *
   * @param input Structured command invocation payload.
   * @returns Validation outcome containing canonical dispatch info and validated args.
   */
  validate(input: CommandInvocationInput): CommandValidationResult {
    const resolved = this.resolveStructuredTarget(input);
    if (!resolved.ok) {
      return resolved;
    }

    const validatedArgs = validateStructuredCommandArgs(
      resolved.target.argsSchema,
      input.args,
      resolved.target.validateArgs,
    );
    if (!validatedArgs.ok) {
      return {
        ok: false,
        commandName: resolved.target.command.name,
        subcommand: resolved.target.subcommand?.name,
        errors: validatedArgs.errors,
        message: validatedArgs.message,
      };
    }

    return {
      ok: true,
      commandName: resolved.target.command.name,
      invokedName: resolved.target.invokedName,
      subcommand: resolved.target.subcommand?.name,
      args: validatedArgs.args,
    };
  }

  /**
   * Validates and executes either a raw slash command string or a structured
   * `CommandInvocationInput` payload. Never calls any handler if schema validation
   * or surface visibility checks fail.
   *
   * @param input Raw slash string (starting with `/`) or structured invocation payload.
   * @param context Runtime context passed into the validated handler.
   * @param surface Calling surface override (defaults to `"chat"` for slash text or `"palette"` for structured input).
   * @returns Structured `CommandExecutionOutcome`.
   */
  async execute(
    input: CommandInvocationInput | string,
    context: TContext,
    surface?: CommandSurface,
  ): Promise<CommandExecutionOutcome<TResult>> {
    if (typeof input === "string") {
      const effectiveSurface = surface ?? "chat";
      const parsed = this.parse(input, effectiveSurface);
      if (!parsed.ok) {
        return {
          ok: false,
          commandName: parsed.commandName,
          subcommand: parsed.subcommand,
          errors: parsed.errors,
          message: parsed.message,
        };
      }

      const target = this.getTargetByCanonical(
        parsed.commandName,
        parsed.invokedName,
        parsed.subcommand,
      )!;
      return this.invokeTarget(target, parsed.args, context, {
        commandName: parsed.commandName,
        invokedName: parsed.invokedName,
        subcommand: parsed.subcommand,
        surface: effectiveSurface,
        rawInput: input,
      });
    }

    const effectiveSurface = surface ?? input.surface ?? "palette";
    const resolved = this.resolveStructuredTarget({
      ...input,
      surface: effectiveSurface,
    });
    if (!resolved.ok) {
      return resolved;
    }

    const validatedArgs = validateStructuredCommandArgs(
      resolved.target.argsSchema,
      input.args,
      resolved.target.validateArgs,
    );
    if (!validatedArgs.ok) {
      return {
        ok: false,
        commandName: resolved.target.command.name,
        subcommand: resolved.target.subcommand?.name,
        errors: validatedArgs.errors,
        message: validatedArgs.message,
      };
    }

    return this.invokeTarget(resolved.target, validatedArgs.args, context, {
      commandName: resolved.target.command.name,
      invokedName: resolved.target.invokedName,
      subcommand: resolved.target.subcommand?.name,
      surface: effectiveSurface,
    });
  }

  /**
   * Convenience alias for `execute(slashInput, context, surface)` when parsing
   * raw slash text.
   *
   * @param input Raw slash command text starting with `/`.
   * @param context Runtime context passed into the validated handler.
   * @param surface Calling surface (defaults to `"chat"`).
   * @returns Structured `CommandExecutionOutcome`.
   */
  async parseAndExecute(
    input: string,
    context: TContext,
    surface: CommandSurface = "chat",
  ): Promise<CommandExecutionOutcome<TResult>> {
    return this.execute(input, context, surface);
  }

  /**
   * Creates an independent `CommandCatalog` copy containing all currently
   * registered commands so extensions can add commands without mutating shared state.
   *
   * @returns Cloned `CommandCatalog`.
   */
  clone(): CommandCatalog<TContext, TResult> {
    const copy = new CommandCatalog<TContext, TResult>();
    for (const def of this.commands.values()) {
      copy.register(def);
    }
    return copy;
  }

  private resolveCommandKey(nameOrAlias: string): string | undefined {
    const trimmed = nameOrAlias.trim();
    const withoutSlash = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
    const key = withoutSlash.toLowerCase();
    if (this.commands.has(key)) {
      return key;
    }
    return this.aliases.get(key);
  }

  private resolveSubcommand(
    command: CommandDefinition<TContext, TResult>,
    nameOrAlias: string,
  ): CommandSubcommandDefinition<TContext, TResult> | undefined {
    const target = nameOrAlias.trim().toLowerCase();
    for (const sub of command.subcommands ?? []) {
      if (sub.name.toLowerCase() === target) {
        return sub;
      }
      if ((sub.aliases ?? []).some((a) => a.toLowerCase() === target)) {
        return sub;
      }
    }
    return undefined;
  }

  private getTargetByCanonical(
    commandName: string,
    invokedName: string,
    subcommandName?: string,
  ): ResolvedTarget<TContext, TResult> | undefined {
    const command = this.commands.get(commandName.toLowerCase());
    if (command === undefined) {
      return undefined;
    }
    if (subcommandName !== undefined) {
      const sub = this.resolveSubcommand(command, subcommandName);
      if (sub === undefined) {
        return undefined;
      }
      return {
        command,
        invokedName,
        subcommand: sub,
        surfaces: sub.surfaces ?? command.surfaces,
        mutatesDiskFiles: sub.mutatesDiskFiles ?? command.mutatesDiskFiles,
        argsSchema: sub.args,
        validateArgs: sub.validateArgs,
        handler: sub.handler,
      };
    }
    if (command.handler === undefined) {
      return undefined;
    }
    return {
      command,
      invokedName,
      surfaces: command.surfaces,
      mutatesDiskFiles: command.mutatesDiskFiles,
      argsSchema: command.args ?? [],
      validateArgs: command.validateArgs,
      handler: command.handler,
    };
  }

  private resolveStructuredTarget(input: CommandInvocationInput):
    | { readonly ok: true; readonly target: ResolvedTarget<TContext, TResult> }
    | {
        readonly ok: false;
        readonly commandName?: string;
        readonly subcommand?: string;
        readonly errors: readonly CommandValidationError[];
        readonly message: string;
      } {
    const rawCmd = input.command.trim();
    const invokedName = rawCmd.startsWith("/") ? rawCmd.slice(1) : rawCmd;
    const key = this.resolveCommandKey(invokedName);
    if (key === undefined) {
      const err = makeError(
        "command",
        "UNKNOWN_COMMAND",
        `Unknown command '/${invokedName}'.`,
      );
      return {
        ok: false,
        commandName: invokedName,
        errors: [err],
        message: err.message,
      };
    }

    const command = this.commands.get(key)!;
    const surface = input.surface ?? "palette";
    if (!command.surfaces.includes(surface)) {
      const err = makeError(
        "surface",
        "VALIDATION_FAILED",
        `Command '/${command.name}' is not available on surface '${surface}'.`,
      );
      return {
        ok: false,
        commandName: command.name,
        errors: [err],
        message: err.message,
      };
    }

    if (command.subcommands !== undefined && command.subcommands.length > 0) {
      const requestedSub = input.subcommand ?? command.defaultSubcommand;
      if (requestedSub === undefined) {
        const available = command.subcommands.map((s) => s.name).join(", ");
        const err = makeError(
          "subcommand",
          "MISSING_SUBCOMMAND",
          `Command '/${command.name}' requires a subcommand (${available}).`,
        );
        return {
          ok: false,
          commandName: command.name,
          errors: [err],
          message: err.message,
        };
      }
      const sub = this.resolveSubcommand(command, requestedSub);
      if (sub === undefined) {
        const available = command.subcommands.map((s) => s.name).join(", ");
        const err = makeError(
          "subcommand",
          "UNKNOWN_SUBCOMMAND",
          `Unknown subcommand '${requestedSub}' for '/${command.name}'. Expected one of: ${available}.`,
        );
        return {
          ok: false,
          commandName: command.name,
          subcommand: requestedSub,
          errors: [err],
          message: err.message,
        };
      }
      const subSurfaces = sub.surfaces ?? command.surfaces;
      if (!subSurfaces.includes(surface)) {
        const err = makeError(
          "surface",
          "VALIDATION_FAILED",
          `Subcommand '/${command.name} ${sub.name}' is not available on surface '${surface}'.`,
        );
        return {
          ok: false,
          commandName: command.name,
          subcommand: sub.name,
          errors: [err],
          message: err.message,
        };
      }
      return {
        ok: true,
        target: {
          command,
          invokedName,
          subcommand: sub,
          surfaces: subSurfaces,
          mutatesDiskFiles: sub.mutatesDiskFiles ?? command.mutatesDiskFiles,
          argsSchema: sub.args,
          validateArgs: sub.validateArgs,
          handler: sub.handler,
        },
      };
    }

    if (input.subcommand !== undefined) {
      const err = makeError(
        "subcommand",
        "UNKNOWN_SUBCOMMAND",
        `Command '/${command.name}' does not accept subcommands (received '${input.subcommand}').`,
      );
      return {
        ok: false,
        commandName: command.name,
        subcommand: input.subcommand,
        errors: [err],
        message: err.message,
      };
    }

    return {
      ok: true,
      target: {
        command,
        invokedName,
        surfaces: command.surfaces,
        mutatesDiskFiles: command.mutatesDiskFiles,
        argsSchema: command.args ?? [],
        validateArgs: command.validateArgs,
        handler: command.handler!,
      },
    };
  }

  private async invokeTarget(
    target: ResolvedTarget<TContext, TResult>,
    args: Readonly<Record<string, unknown>>,
    context: TContext,
    meta: CommandExecutionMeta,
  ): Promise<CommandExecutionOutcome<TResult>> {
    try {
      const result = await target.handler(args, context, meta);
      return {
        ok: true,
        commandName: meta.commandName,
        invokedName: meta.invokedName,
        subcommand: meta.subcommand,
        mutatesDiskFiles: target.mutatesDiskFiles,
        result,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      const code =
        error instanceof CommandExecutionError
          ? error.code
          : "VALIDATION_FAILED";
      const field =
        error instanceof CommandExecutionError ? error.field : "execution";
      return {
        ok: false,
        commandName: meta.commandName,
        subcommand: meta.subcommand,
        errors: [makeError(field, code, message)],
        message,
      };
    }
  }
}

/** Alias type exposing `CommandCatalog` as `CommandRegistry` for registry-oriented consumers. */
export type CommandRegistry<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
> = CommandCatalog<TContext, TResult>;

/**
 * Instantiates an empty schema-validated `CommandCatalog`, optionally seeded
 * with an initial list of command definitions.
 *
 * @param definitions Optional initial command definitions to register.
 * @returns Newly created `CommandCatalog`.
 */
export function createCommandCatalog<
  TContext = CoreCommandContext,
  TResult = CoreCommandResult,
>(
  definitions?: readonly CommandDefinition<TContext, TResult>[],
): CommandCatalog<TContext, TResult> {
  const catalog = new CommandCatalog<TContext, TResult>();
  if (definitions !== undefined && definitions.length > 0) {
    catalog.registerMany(definitions);
  }
  return catalog;
}

/**
 * Alias factory for `createCommandCatalog` returning a schema-validated `CommandRegistry`.
 *
 * @param definitions Optional initial command definitions to register.
 * @returns Newly created `CommandCatalog` / `CommandRegistry`.
 */
export const createCommandRegistry = createCommandCatalog;

/**
 * Parses and validates a raw slash command input string against `catalog`.
 *
 * Time Complexity: O(T + F), where T is input tokens and F is target schema fields.
 * Space Complexity: O(T + F).
 *
 * @param catalog Target `CommandCatalog` or `CommandRegistry`.
 * @param input Raw slash input starting with `/`.
 * @param surface Optional calling surface constraint (`"chat"`, `"palette"`, `"cli"`).
 * @returns Parsed and schema-validated command invocation or structured errors.
 */
export function parseSlashCommandInput<TContext, TResult>(
  catalog: CommandCatalog<TContext, TResult>,
  input: string,
  surface?: CommandSurface,
): ParseSlashCommandResult {
  return catalog.parse(input, surface);
}
