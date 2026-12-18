import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getEbookFormatFromFileName,
  isEbookFileName,
  parseEbookDocument,
} from "@kveria/ebook-parser";
import {
  createXdgPersistenceStore,
  parseJsoncContent,
} from "@kveria/host-services";

const createdTempDirs: string[] = [];

async function expectParseErrorCode(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toMatchObject({ name: "EbookParseError", code });
    return;
  }
  throw new Error(`Expected EbookParseError with code ${code}`);
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-extracted-packages-"));
  createdTempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("extracted desktop packages", () => {
  test("ebook parser package preserves format detection and error contracts", async () => {
    expect(getEbookFormatFromFileName("novel.epub")).toBe("epub");
    expect(getEbookFormatFromFileName("novel.azw3")).toBe("azw3");
    expect(isEbookFileName("novel.txt")).toBe(false);

    await expectParseErrorCode(
      parseEbookDocument(new Uint8Array(), { fileName: "empty.epub" }),
      "CORRUPT_FILE",
    );
    await expectParseErrorCode(
      parseEbookDocument(new Uint8Array([1, 2]), {
        fileName: "large.epub",
        maxInputBytes: 1,
      }),
      "OVERSIZED_INPUT",
    );
    await expectParseErrorCode(
      parseEbookDocument(new TextEncoder().encode("plain text"), {
        fileName: "plain.txt",
      }),
      "UNSUPPORTED_FORMAT",
    );
  });

  test("host services package persists XDG onboarding state without Electron", () => {
    const base = makeTempDir();
    const env = {
      HOME: join(base, "home"),
      XDG_CONFIG_HOME: join(base, "xdg-config"),
      XDG_DATA_HOME: join(base, "xdg-data"),
      XDG_STATE_HOME: join(base, "xdg-state"),
      XDG_CACHE_HOME: join(base, "xdg-cache"),
      KVERIA_CONFIG_PATH: join(base, "kveria-config"),
      KVERIA_VAULT_PATH: join(base, "kveria-vaults"),
      KVERIA_DATA_PATH: join(base, "kveria-data"),
      KVERIA_STATE_PATH: join(base, "kveria-state"),
      KVERIA_CACHE_PATH: join(base, "kveria-cache"),
    } as const;
    const store = createXdgPersistenceStore(env);

    expect(store.isFirstLaunch()).toBe(true);
    const result = store.completeOnboarding({
      locale: "en",
      theme: "dark",
      createQuickstart: false,
      createdAt: "2026-12-09T12:00:00.000Z",
    });

    expect(result.profile.locale).toBe("en");
    expect(store.isFirstLaunch()).toBe(false);
    expect(store.readProfile("default")?.theme).toBe("dark");
    expect(parseJsoncContent('{ "a": 1, // comment\n }')).toEqual({ a: 1 });
  });
});
