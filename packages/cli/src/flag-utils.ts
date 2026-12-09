/** Parsed value and updated argument index returned by `readFlagValue`. */
export interface FlagValueReadResult {
  /** Extracted non-empty string value supplied for the CLI flag. */
  readonly value: string;
  /** Index of the last consumed token in `args`. */
  readonly nextIndex: number;
}

/**
 * Extracts a required value for a CLI flag supporting both `--flag=value`
 * inline syntax and `--flag value` two-token syntax.
 *
 * @param args Raw CLI argument list.
 * @param index Current index of the flag token within `args`.
 * @param flagName Canonical flag name (for example, `"--vault"` or `"-o"`).
 * @returns Extracted value and updated argument index.
 * @throws {Error} If the inline or following value is missing or empty.
 */
export function readFlagValue(
  args: readonly string[],
  index: number,
  flagName: string,
): FlagValueReadResult {
  const token = args[index]!;
  const eqPrefix = `${flagName}=`;
  if (token.startsWith(eqPrefix)) {
    const inlineValue = token.slice(eqPrefix.length);
    if (inlineValue.length === 0) {
      throw new Error(`Flag ${flagName} requires a non-empty value.`);
    }
    return { value: inlineValue, nextIndex: index };
  }

  const nextToken = args[index + 1];
  if (nextToken === undefined || nextToken.length === 0) {
    throw new Error(`Flag ${flagName} requires a value.`);
  }
  return { value: nextToken, nextIndex: index + 1 };
}
