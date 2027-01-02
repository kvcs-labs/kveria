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
  MAX_VAULT_GREP_CONTEXT_LINES,
  MAX_VAULT_GREP_MAX_MATCHES,
  fuzzyMatchItems,
  grepInMemoryDocuments,
  matchesSourceGlob,
  shouldIncludeSourceFile,
  utf8ByteLengthPure,
  validateSafeRegexPattern,
  type VaultManifest,
} from "@kveria/core";
import { validateVaultGrepRequest } from "@kveria/desktop-ipc";
import {
  fuzzyFindVaultFiles,
  grepVaultSources,
  MAX_GREP_FILE_BYTES,
} from "@kveria/retrieval";
import { VaultGrepDialog } from "@kveria/workbench-ui";
import { createWorkbenchStore } from "@kveria/workbench-state";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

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

  test("grepInMemoryDocuments supports offset pagination and bounded context lines", () => {
    const docs = [
      {
        sourceRefId: "src-a",
        docPath: "/vault/a.md",
        relativePath: "a.md",
        text: ["line0", "line1 hit-1", "line2", "line3 hit-2", "line4"].join(
          "\r\n",
        ),
      },
      {
        sourceRefId: "src-a",
        docPath: "/vault/b.md",
        relativePath: "b.md",
        text: ["top hit-3", "mid", "bot hit-4"].join("\n"),
      },
    ];

    const page1 = grepInMemoryDocuments(docs, {
      pattern: "hit-",
      maxMatches: 2,
      offset: 0,
      contextLines: 1,
    });
    expect(page1.totalMatches).toBe(4);
    expect(page1.offset).toBe(0);
    expect(page1.truncated).toBe(true);
    expect(page1.hasMore).toBe(true);
    expect(page1.matches.map((m) => `${m.relativePath}:${m.line}`)).toEqual([
      "a.md:2",
      "a.md:4",
    ]);
    expect(page1.matches[0]?.beforeLines).toEqual(["line0"]);
    expect(page1.matches[0]?.afterLines).toEqual(["line2"]);

    const page2 = grepInMemoryDocuments(docs, {
      pattern: "hit-",
      maxMatches: 2,
      offset: 2,
      contextLines: 10, // clamped to MAX_VAULT_GREP_CONTEXT_LINES (5)
    });
    expect(page2.totalMatches).toBe(4);
    expect(page2.offset).toBe(2);
    expect(page2.truncated).toBe(false);
    expect(page2.hasMore).toBe(false);
    expect(page2.matches.map((m) => `${m.relativePath}:${m.line}`)).toEqual([
      "b.md:1",
      "b.md:3",
    ]);
    expect(page2.matches[0]?.beforeLines).toEqual([]);
    expect(page2.matches[0]?.afterLines).toEqual(["mid", "bot hit-4"]);
    expect(page2.matches[1]?.beforeLines).toEqual(["top hit-3", "mid"]);
    expect(page2.matches[1]?.afterLines).toEqual([]);

    expect(() =>
      grepInMemoryDocuments(docs, { pattern: "hit-", offset: -1 }),
    ).toThrow();
    expect(() =>
      grepInMemoryDocuments(docs, { pattern: "hit-", contextLines: -1 }),
    ).toThrow();
  });

  test("grepVaultSources and validateVaultGrepRequest enforce pagination and context bounds", () => {
    const srcRoot = makeTempDir("kveria-grep-page-");
    writeFileSync(
      join(srcRoot, "one.md"),
      "before-1\nneedle A\nafter-1\nneedle B\nafter-2\n",
      "utf8",
    );
    writeFileSync(join(srcRoot, "two.md"), "ctx\nneedle C\nend\n", "utf8");

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "grep-page-vault",
      name: "Grep Page Vault",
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

    const page1 = grepVaultSources({
      manifest,
      pattern: "needle",
      maxMatches: 2,
      offset: 0,
      contextLines: 1,
    });
    expect(page1.totalMatches).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.matches).toHaveLength(2);
    expect(page1.matches[0]?.beforeLines).toEqual(["before-1"]);
    expect(page1.matches[0]?.afterLines).toEqual(["after-1"]);

    const page2 = grepVaultSources({
      manifest,
      pattern: "needle",
      maxMatches: 2,
      offset: 2,
      contextLines: 1,
    });
    expect(page2.totalMatches).toBe(3);
    expect(page2.hasMore).toBe(false);
    expect(page2.matches).toHaveLength(1);
    expect(page2.matches[0]?.relativePath).toBe("two.md");
    expect(page2.matches[0]?.beforeLines).toEqual(["ctx"]);
    expect(page2.matches[0]?.afterLines).toEqual(["end"]);

    const validated = validateVaultGrepRequest({
      pattern: "needle",
      maxMatches: MAX_VAULT_GREP_MAX_MATCHES,
      offset: 200,
      contextLines: MAX_VAULT_GREP_CONTEXT_LINES,
    });
    expect(validated.maxMatches).toBe(MAX_VAULT_GREP_MAX_MATCHES);
    expect(validated.offset).toBe(200);
    expect(validated.contextLines).toBe(MAX_VAULT_GREP_CONTEXT_LINES);

    expect(() =>
      validateVaultGrepRequest({
        pattern: "needle",
        maxMatches: MAX_VAULT_GREP_MAX_MATCHES + 1,
      }),
    ).toThrow();
    expect(() =>
      validateVaultGrepRequest({
        pattern: "needle",
        contextLines: MAX_VAULT_GREP_CONTEXT_LINES + 1,
      }),
    ).toThrow();
    expect(() =>
      validateVaultGrepRequest({
        pattern: "needle",
        offset: -5,
      }),
    ).toThrow();
  });

  test("VaultGrepDialog renders grouped file headers, context lines, selectors, and load-more button", () => {
    const html = renderToStaticMarkup(
      createElement(VaultGrepDialog, {
        open: true,
        locale: "en",
        query: "needle",
        mode: "literal",
        caseSensitive: false,
        maxMatches: 200,
        contextLines: 1,
        loading: false,
        loadingMore: false,
        error: null,
        result: {
          matches: [
            {
              sourceRefId: "src-a",
              docPath: "/vault/a.md",
              relativePath: "a.md",
              line: 2,
              column: 1,
              utf8ByteOffset: 7,
              matchLength: 6,
              lineText: "needle hit",
              beforeLines: ["before line"],
              afterLines: ["after line"],
            },
          ],
          totalMatches: 5,
          truncated: true,
          offset: 0,
          hasMore: true,
          searchedFiles: 2,
          skippedBinaryFiles: 0,
          skippedOversizeFiles: 0,
        },
        onClose: () => {},
        onQueryChange: () => {},
        onModeChange: () => {},
        onCaseSensitiveChange: () => {},
        onMaxMatchesChange: () => {},
        onContextLinesChange: () => {},
        onLoadMore: () => {},
        onSearch: () => {},
        onSelectMatch: () => {},
      }),
    );

    expect(html).toContain('data-testid="kveria-vault-grep-group-toggle"');
    expect(html).toContain('data-testid="kveria-vault-grep-max-matches"');
    expect(html).toContain('data-testid="kveria-vault-grep-context-lines"');
    expect(html).toContain('data-testid="kveria-vault-grep-group-src-a:a.md"');
    expect(html).toContain("before line");
    expect(html).toContain("after line");
    expect(html).toContain('data-testid="kveria-vault-grep-load-more"');
    expect(html).toContain("Load more (4 remaining)");
  });

  test("grep supports wholeWord (ASCII/Unicode) and ad-hoc includeGlobs/excludeGlobs filters", () => {
    const docs = [
      {
        sourceRefId: "src-a",
        docPath: "/vault/docs/guide.md",
        relativePath: "docs/guide.md",
        text: "cat scatter cat_1 (cat) CAT! cat中文",
      },
      {
        sourceRefId: "src-a",
        docPath: "/vault/archive/old.md",
        relativePath: "archive/old.md",
        text: "cat in archive",
      },
      {
        sourceRefId: "src-a",
        docPath: "/vault/docs/raw.txt",
        relativePath: "docs/raw.txt",
        text: "cat in txt",
      },
    ];

    const literalWord = grepInMemoryDocuments(docs, {
      pattern: "cat",
      mode: "literal",
      wholeWord: true,
      includeGlobs: ["**/*.md"],
      excludeGlobs: ["archive/**"],
    });
    expect(
      literalWord.matches.map((m) => `${m.relativePath}:${m.column}`),
    ).toEqual(["docs/guide.md:1", "docs/guide.md:20", "docs/guide.md:25"]);

    const regexWord = grepInMemoryDocuments(docs, {
      pattern: "cat",
      mode: "regex",
      caseSensitive: true,
      wholeWord: true,
      includeGlobs: ["docs/**/*.md"],
    });
    expect(regexWord.matches.map((m) => m.column)).toEqual([1, 20]);

    const validated = validateVaultGrepRequest({
      pattern: "cat",
      wholeWord: true,
      includeGlobs: [" **/*.md "],
      excludeGlobs: ["**/archive/**"],
    });
    expect(validated.wholeWord).toBe(true);
    expect(validated.includeGlobs).toEqual(["**/*.md"]);
    expect(validated.excludeGlobs).toEqual(["**/archive/**"]);

    expect(() =>
      validateVaultGrepRequest({
        pattern: "cat",
        includeGlobs: ["bad\u0000glob"],
      }),
    ).toThrow();
    expect(() =>
      validateVaultGrepRequest({
        pattern: "cat",
        excludeGlobs: Array.from({ length: 33 }, () => "*.md"),
      }),
    ).toThrow();

    const html = renderToStaticMarkup(
      createElement(VaultGrepDialog, {
        open: true,
        locale: "en",
        query: "cat",
        mode: "literal",
        caseSensitive: false,
        wholeWord: true,
        sourceId: "src-a",
        availableSources: [{ id: "src-a", label: "Primary" }],
        includeGlobs: "**/*.md",
        excludeGlobs: "archive/**",
        loading: false,
        error: null,
        result: null,
        onClose: () => {},
        onQueryChange: () => {},
        onModeChange: () => {},
        onCaseSensitiveChange: () => {},
        onWholeWordChange: () => {},
        onSourceIdChange: () => {},
        onIncludeGlobsChange: () => {},
        onExcludeGlobsChange: () => {},
        onSearch: () => {},
        onSelectMatch: () => {},
      }),
    );
    expect(html).toContain('data-testid="kveria-vault-grep-whole-word"');
    expect(html).toContain('data-testid="kveria-vault-grep-source-select"');
    expect(html).toContain('data-testid="kveria-vault-grep-include-globs"');
    expect(html).toContain('data-testid="kveria-vault-grep-exclude-globs"');
    expect(html).toContain("Primary (src-a)");
  });

  test("workbench store manages bounded search history, pinning, and VaultGrepDialog renders history/pin UI", async () => {
    const store = createWorkbenchStore({
      locale: "en",
    });
    store.setState({
      activeNotePath: "/vault/a.md",
      activeDocumentText: "alpha beta needle\nneedle two",
    });

    for (let i = 0; i < 15; i += 1) {
      store.getState().recordVaultGrepHistory(`q-${i}`);
    }
    store.getState().recordVaultGrepHistory("q-3"); // moves to front, deduplicated
    const history = store.getState().vaultGrepHistory;
    expect(history).toHaveLength(12);
    expect(history[0]).toBe("q-3");
    expect(history.filter((h) => h === "q-3")).toHaveLength(1);

    await store.getState().runVaultGrep({
      pattern: "needle",
      recordHistory: true,
    });
    expect(store.getState().vaultGrepHistory[0]).toBe("needle");
    expect(store.getState().vaultGrepResult?.matches.length).toBeGreaterThan(0);

    store.getState().pinVaultGrepResults();
    expect(store.getState().vaultGrepPinnedQuery).toBe("needle");
    expect(store.getState().vaultGrepPinnedResult?.matches.length).toBe(
      store.getState().vaultGrepResult?.matches.length,
    );

    const html = renderToStaticMarkup(
      createElement(VaultGrepDialog, {
        open: true,
        locale: "en",
        query: "needle",
        mode: "literal",
        caseSensitive: false,
        history: store.getState().vaultGrepHistory,
        pinnedQuery: store.getState().vaultGrepPinnedQuery,
        loading: false,
        error: null,
        result: store.getState().vaultGrepResult,
        onClose: () => {},
        onQueryChange: () => {},
        onModeChange: () => {},
        onCaseSensitiveChange: () => {},
        onClearHistory: () => {},
        onPinResults: () => {},
        onSearch: () => {},
        onSelectMatch: () => {},
      }),
    );
    expect(html).toContain('data-testid="kveria-vault-grep-pin"');
    expect(html).toContain('data-testid="kveria-vault-grep-history"');
    expect(html).toContain('data-testid="kveria-vault-grep-history-clear"');

    store.getState().clearPinnedVaultGrepResults();
    expect(store.getState().vaultGrepPinnedResult).toBeNull();
    store.getState().clearVaultGrepHistory();
    expect(store.getState().vaultGrepHistory).toEqual([]);
  });
});
