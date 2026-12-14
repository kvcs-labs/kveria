import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_KEYBINDINGS,
  fuzzyMatchItems,
  grepInMemoryDocuments,
  matchesSourceGlob,
  shouldIncludeSourceFile,
  utf8ByteLengthPure,
  validateSafeRegexPattern,
  type VaultManifest,
} from "@kveria/core";
import {
  fuzzyFindVaultFiles,
  grepVaultSources,
  MAX_GREP_FILE_BYTES,
} from "@kveria/retrieval";

const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-grep-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("fzf Fuzzy Ranking, Browser In-Memory Grep & Confined Disk Vault Grep", () => {
  test("fuzzyMatchItems ranks paths via fzf extended syntax and returns sorted highlight positions", () => {
    const items = [
      { id: "1", path: "archive/2025/old-notes.md" },
      { id: "2", path: "notes/k5-offsets-spec.md" },
      { id: "3", path: "notes/architecture/qcce-closure.md" },
      { id: "4", path: "docs/other/k5_legacy_summary.txt" },
    ];

    const emptyRes = fuzzyMatchItems(items, "   ", {
      selector: (it) => it.path,
      limit: 2,
    });
    expect(emptyRes).toHaveLength(2);
    expect(emptyRes[0]?.score).toBe(0);
    expect(emptyRes[0]?.positions).toEqual([]);

    const ranked = fuzzyMatchItems(items, "k5 offset .md$", {
      selector: (it) => it.path,
      extended: true,
    });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.item.id).toBe("2");
    expect(ranked[0]?.score).toBeGreaterThan(0);
    const positions = ranked[0]?.positions ?? [];
    expect(positions.length).toBeGreaterThan(0);
    const sorted = [...positions].sort((a, b) => a - b);
    expect(positions).toEqual(sorted);

    // Negation filter via extended syntax
    const negated = fuzzyMatchItems(items, "notes !archive", {
      selector: (it) => it.path,
      extended: true,
    });
    expect(negated.some((r) => r.item.id === "1")).toBe(false);
    expect(negated.some((r) => r.item.id === "2")).toBe(true);

    // Invalid limit returns empty array
    expect(
      fuzzyMatchItems(items, "notes", { selector: (it) => it.path, limit: 0 }),
    ).toEqual([]);
  });

  test("validateSafeRegexPattern blocks ReDoS constructs while allowing safe bounded expressions", () => {
    expect(() => validateSafeRegexPattern("")).toThrow();
    expect(() => validateSafeRegexPattern("a".repeat(257))).toThrow();
    expect(() => validateSafeRegexPattern("(a+)+")).toThrow();
    expect(() => validateSafeRegexPattern("((a+))*")).toThrow();
    expect(() => validateSafeRegexPattern("(a|b)+")).toThrow();
    expect(() => validateSafeRegexPattern("((a|aa))+")).toThrow();
    expect(() => validateSafeRegexPattern("[^](a+)+]")).toThrow();
    expect(() => validateSafeRegexPattern("[](a+)+]")).toThrow();
    expect(() => validateSafeRegexPattern("a**")).toThrow();
    expect(() => validateSafeRegexPattern("(foo)\\1")).toThrow();
    expect(() => validateSafeRegexPattern("(?<g>foo)\\k<g>")).toThrow();
    expect(() => validateSafeRegexPattern("[abc")).toThrow();
    expect(() => validateSafeRegexPattern("(abc")).toThrow();
    expect(() => validateSafeRegexPattern("abc)")).toThrow();
    expect(() => validateSafeRegexPattern("abc\\")).toThrow();

    // Safe patterns
    expect(() => validateSafeRegexPattern("(?:foo)+")).not.toThrow();
    expect(() => validateSafeRegexPattern("^#+\\s+[A-Z]+$")).not.toThrow();
    expect(() => validateSafeRegexPattern("[a-z0-9]{1,8}")).not.toThrow();
    expect(() => validateSafeRegexPattern("alpha|beta")).not.toThrow();
  });

  test("grepInMemoryDocuments computes exact line, column, CRLF & multi-byte UTF-8 byte offsets", () => {
    const line1 = "αβγ 🚀 match1";
    const line2 = "second MATCH1 line";
    const textA = `${line1}\r\n${line2}\n`;
    const docs = [
      {
        sourceRefId: "b-src",
        docPath: "/vault/b/note.md",
        relativePath: "z.md",
        text: "Alpha match1",
      },
      {
        sourceRefId: "a-src",
        docPath: "/vault/a/utf8.md",
        relativePath: "utf8.md",
        text: textA,
      },
    ];

    const ciResult = grepInMemoryDocuments(docs, {
      pattern: "match1",
      mode: "literal",
      caseSensitive: false,
    });
    expect(ciResult.searchedFiles).toBe(2);
    expect(ciResult.totalMatches).toBe(3);
    expect(ciResult.truncated).toBe(false);
    // Deterministic ordering: a-src comes before b-src
    expect(ciResult.matches[0]?.sourceRefId).toBe("a-src");
    expect(ciResult.matches[0]?.line).toBe(1);
    expect(ciResult.matches[0]?.column).toBe(line1.indexOf("match1") + 1);
    expect(ciResult.matches[0]?.utf8ByteOffset).toBe(
      utf8ByteLengthPure("αβγ 🚀 "),
    );
    expect(ciResult.matches[0]?.matchLength).toBe(6);

    // Line 2 offset accounts for CRLF (2 bytes)
    expect(ciResult.matches[1]?.line).toBe(2);
    expect(ciResult.matches[1]?.utf8ByteOffset).toBe(
      utf8ByteLengthPure(`${line1}\r\n`) + utf8ByteLengthPure("second "),
    );

    // Case-sensitive + maxMatches cap
    const csResult = grepInMemoryDocuments(docs, {
      pattern: "MATCH1",
      mode: "literal",
      caseSensitive: true,
      maxMatches: 1,
    });
    expect(csResult.matches).toHaveLength(1);
    expect(csResult.totalMatches).toBe(1);
    expect(csResult.truncated).toBe(false);

    const capped = grepInMemoryDocuments(docs, {
      pattern: "match1",
      maxMatches: 2,
    });
    expect(capped.matches).toHaveLength(2);
    expect(capped.totalMatches).toBe(3);
    expect(capped.truncated).toBe(true);

    // Regex mode + sourceId filter
    const regexFiltered = grepInMemoryDocuments(docs, {
      pattern: "\\bMATCH\\d",
      mode: "regex",
      caseSensitive: false,
      sourceId: "a-src",
    });
    expect(regexFiltered.searchedFiles).toBe(1);
    expect(regexFiltered.matches).toHaveLength(2);
  });

  test("matchesSourceGlob and shouldIncludeSourceFile evaluate globs cleanly", () => {
    expect(matchesSourceGlob("notes/a/b.md", "**/*.md")).toBe(true);
    expect(matchesSourceGlob("notes/a/b.png", "**/*.md")).toBe(false);
    expect(
      shouldIncludeSourceFile("notes/ok.md", ["**/*.md"], ["**/.git/**"]),
    ).toBe(true);
    expect(
      shouldIncludeSourceFile(".git/config.md", ["**/*.md"], ["**/.git/**"]),
    ).toBe(false);
  });

  test("grepVaultSources and fuzzyFindVaultFiles confine symlinks, skip sensitive/binary/oversize files", () => {
    const root = makeTempDir();
    const srcRoot = join(root, "notes");
    const outsideDir = join(root, "outside");
    mkdirSync(join(srcRoot, "sub"), { recursive: true });
    mkdirSync(join(srcRoot, ".git"), { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const noteA = join(srcRoot, "alpha.md");
    const noteB = join(srcRoot, "sub", "beta.md");
    const binaryPng = join(srcRoot, "diagram.png");
    const nulText = join(srcRoot, "nul-blob.md");
    const envFile = join(srcRoot, ".env.local");
    const gitFile = join(srcRoot, ".git", "HEAD");
    const oversizeFile = join(srcRoot, "huge.md");
    const outsideSecret = join(outsideDir, "secret.md");

    writeFileSync(noteA, "# Alpha\nKVCS grounding token here.\n", "utf8");
    writeFileSync(noteB, "中文前缀 KVCS regex123 hit\n", "utf8");
    writeFileSync(binaryPng, "KVCS fake png bytes", "utf8");
    writeFileSync(nulText, Buffer.from("KVCS\0binary\n"));
    writeFileSync(envFile, "KVCS_SECRET=123\n", "utf8");
    writeFileSync(gitFile, "KVCS ref: main\n", "utf8");
    writeFileSync(
      oversizeFile,
      `${"x".repeat(MAX_GREP_FILE_BYTES + 16)}KVCS\n`,
      "utf8",
    );
    writeFileSync(outsideSecret, "KVCS secret outside vault\n", "utf8");

    // Symlink escape must be excluded
    symlinkSync(outsideSecret, join(srcRoot, "escape-file.md"));
    symlinkSync(outsideDir, join(srcRoot, "escape-dir"));

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "grep-test-vault",
      name: "Grep Test Vault",
      createdAt: "2026-12-14T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "src-notes",
          label: "Notes",
          rootUri: `file://${srcRoot}`,
          includeGlobs: [],
          excludeGlobs: [],
        },
      ],
    };

    const grepRes = grepVaultSources({
      manifest,
      pattern: "KVCS",
      mode: "literal",
    });

    expect(grepRes.searchedFiles).toBe(2);
    expect(grepRes.skippedBinaryFiles).toBe(2);
    expect(grepRes.skippedOversizeFiles).toBe(1);
    expect(grepRes.matches.map((m) => m.relativePath)).toEqual([
      "alpha.md",
      "sub/beta.md",
    ]);
    expect(grepRes.matches[1]?.utf8ByteOffset).toBe(
      utf8ByteLengthPure("中文前缀 "),
    );

    // Fuzzy find excludes .env, .git, and symlink escapes
    const fuzzyRes = fuzzyFindVaultFiles({
      manifest,
      query: "beta",
    });
    expect(fuzzyRes.matches.some((m) => m.relativePath === "sub/beta.md")).toBe(
      true,
    );
    expect(
      fuzzyRes.matches.some(
        (m) =>
          m.relativePath.includes("escape") ||
          m.relativePath.includes(".env") ||
          m.relativePath.includes(".git"),
      ),
    ).toBe(false);

    // Ensure keybindings include workbench.vaultSearch on Mod+Shift+F
    const vaultSearchBinding = DEFAULT_KEYBINDINGS.find(
      (b) => b.commandId === "workbench.vaultSearch",
    );
    expect(vaultSearchBinding?.chord).toBe("Mod+Shift+F");
  });
});
