import type { ParseSkillMarkdownResult } from "./types.ts";

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function isValidSkillName(name: string): boolean {
  if (name.length === 0 || name.length > 64) {
    return false;
  }
  const first = name.charCodeAt(0);
  const firstOk =
    (first >= 0x30 && first <= 0x39) ||
    (first >= 0x41 && first <= 0x5a) ||
    (first >= 0x61 && first <= 0x7a);
  if (!firstOk) {
    return false;
  }
  for (let i = 1; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    const isAlnum =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a);
    if (isAlnum || code === 0x2e || code === 0x5f || code === 0x2d) {
      continue;
    }
    return false;
  }
  return true;
}

function countLeadingSpaces(line: string): number {
  let count = 0;
  while (count < line.length && line[count] === " ") {
    count += 1;
  }
  return count;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    return trimmed;
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    let out = "";
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (ch === "\\" && i + 1 < inner.length) {
        const next = inner[i + 1]!;
        if (next === "n") {
          out += "\n";
        } else if (next === "t") {
          out += "\t";
        } else if (next === "r") {
          out += "\r";
        } else {
          out += next;
        }
        i += 1;
      } else {
        out += ch;
      }
    }
    return out;
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
}

function parseInlineYamlList(raw: string): readonly string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  if (inner.length === 0) {
    return [];
  }

  const items: string[] = [];
  let current = "";
  let quoteChar: '"' | "'" | null = null;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quoteChar !== null) {
      if (ch === "\\" && quoteChar === '"' && i + 1 < inner.length) {
        current += ch + inner[i + 1]!;
        i += 1;
        continue;
      }
      current += ch;
      if (ch === quoteChar) {
        quoteChar = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      current += ch;
      continue;
    }

    if (ch === ",") {
      const item = unquoteYamlScalar(current).trim();
      if (item.length > 0) {
        items.push(item);
      }
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = unquoteYamlScalar(current).trim();
  if (tail.length > 0) {
    items.push(tail);
  }
  return items;
}

function splitLinesLinear(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i === text.length || text[i] === "\n") {
      let end = i;
      if (end > start && text[end - 1] === "\r") {
        end -= 1;
      }
      lines.push(text.slice(start, end));
      start = i + 1;
    }
  }
  return lines;
}

function dedupeStrings(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    const trimmed = item.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Parses a declarative `SKILL.md` file (YAML frontmatter + Markdown body)
 * using an `O(N)` linear line scanner with zero backtracking regular expressions.
 *
 * Time Complexity: O(N), where N is `rawMarkdown.length`.
 * Space Complexity: O(N).
 *
 * @param rawMarkdown Raw UTF-8 text of a `SKILL.md` file.
 * @returns Validated `SkillFrontmatter` and instruction body, or a structured error message.
 */
export function parseSkillMarkdown(
  rawMarkdown: string,
): ParseSkillMarkdownResult {
  const normalized = rawMarkdown.startsWith("\uFEFF")
    ? rawMarkdown.slice(1)
    : rawMarkdown;
  const lines = splitLinesLinear(normalized);
  if (lines.length === 0 || lines[0]!.trim() !== "---") {
    return {
      ok: false,
      error: "SKILL.md must begin with a YAML frontmatter '---' delimiter.",
    };
  }

  let closingLineIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === "---" || trimmed === "...") {
      closingLineIndex = i;
      break;
    }
  }

  if (closingLineIndex === -1) {
    return {
      ok: false,
      error: "SKILL.md YAML frontmatter is missing a closing '---' delimiter.",
    };
  }

  const scalars: Record<string, string> = {};
  const metadata: Record<string, string> = {};
  const triggers: string[] = [];
  let activeBlockSection: "triggers" | "metadata" | null = null;
  let blockBaseIndent = -1;

  for (let i = 1; i < closingLineIndex; i += 1) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }

    const indent = countLeadingSpaces(rawLine);

    if (
      activeBlockSection === "triggers" &&
      indent > blockBaseIndent &&
      (trimmed.startsWith("- ") || trimmed === "-")
    ) {
      const itemText = unquoteYamlScalar(trimmed.slice(1)).trim();
      if (itemText.length > 0) {
        triggers.push(itemText);
      }
      continue;
    }

    if (activeBlockSection === "metadata" && indent > blockBaseIndent) {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx > 0) {
        const metaKey = trimmed.slice(0, colonIdx).trim();
        const metaValue = unquoteYamlScalar(trimmed.slice(colonIdx + 1));
        if (metaKey.length > 0 && !FORBIDDEN_KEYS.has(metaKey)) {
          Object.defineProperty(metadata, metaKey, {
            value: metaValue,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        continue;
      }
    }

    if (indent === 0) {
      activeBlockSection = null;
      blockBaseIndent = -1;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) {
      return {
        ok: false,
        error: `Malformed YAML frontmatter line ${i + 1}: expected 'key: value'.`,
      };
    }

    const key = trimmed.slice(0, colonIdx).trim();
    if (FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase())) {
      return {
        ok: false,
        error: `Forbidden frontmatter key '${key}' at line ${i + 1}.`,
      };
    }

    const rawValue = trimmed.slice(colonIdx + 1).trim();

    if (key === "triggers") {
      if (rawValue.length === 0) {
        activeBlockSection = "triggers";
        blockBaseIndent = indent;
        continue;
      }
      const inlineList = parseInlineYamlList(rawValue);
      if (inlineList !== null) {
        triggers.push(...inlineList);
      } else {
        const single = unquoteYamlScalar(rawValue).trim();
        if (single.length > 0) {
          triggers.push(single);
        }
      }
      continue;
    }

    if (key === "metadata" && rawValue.length === 0) {
      activeBlockSection = "metadata";
      blockBaseIndent = indent;
      continue;
    }

    if (rawValue.length > 0) {
      Object.defineProperty(scalars, key, {
        value: unquoteYamlScalar(rawValue),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  const name = (scalars.name ?? "").trim();
  if (!isValidSkillName(name)) {
    return {
      ok: false,
      error:
        "SKILL.md frontmatter 'name' must be 1..64 characters matching [a-zA-Z0-9][a-zA-Z0-9._-]*.",
    };
  }

  const description = (scalars.description ?? "").trim();
  if (description.length === 0) {
    return {
      ok: false,
      error: "SKILL.md frontmatter requires a non-empty 'description'.",
    };
  }

  const version = scalars.version?.trim();
  const license = scalars.license?.trim();
  const instructions = lines
    .slice(closingLineIndex + 1)
    .join("\n")
    .trim();

  return {
    ok: true,
    frontmatter: {
      name,
      description,
      triggers: dedupeStrings(triggers),
      ...(version !== undefined && version.length > 0 ? { version } : {}),
      ...(license !== undefined && license.length > 0 ? { license } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    },
    instructions,
  };
}
