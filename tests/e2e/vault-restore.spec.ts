import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const ELECTRON_ENTRY = join(REPO_ROOT, "apps/desktop/dist/electron-main.mjs");

function resolveElectronExecutable(): string | null {
  const envOverride = process.env.PLAYWRIGHT_ELECTRON_EXECUTABLE_PATH?.trim();
  if (envOverride !== undefined && envOverride.length > 0) {
    return existsSync(envOverride) ? envOverride : null;
  }
  const whichResult = spawnSync("sh", ["-c", "command -v electron"], {
    encoding: "utf8",
  });
  if (whichResult.status === 0) {
    const candidate = whichResult.stdout.trim();
    if (candidate.length > 0 && existsSync(candidate)) {
      return candidate;
    }
  }
  const candidates: string[] = [];
  try {
    for (const entry of readdirSync("/nix/store")) {
      if (!/-electron-\d/.test(entry)) {
        continue;
      }
      const candidate = join("/nix/store", entry, "bin/electron");
      if (existsSync(candidate)) {
        candidates.push(candidate);
      }
    }
  } catch {
    return null;
  }
  candidates.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return candidates.at(-1) ?? null;
}

function makeIsolatedEnv(baseDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("KVERIA_")) {
      env[key] = value;
    }
  }
  const homeDir = join(baseDir, "home");
  mkdirSync(homeDir, { recursive: true });
  env.HOME = homeDir;
  env.XDG_CONFIG_HOME = join(baseDir, "xdg-config");
  env.XDG_DATA_HOME = join(baseDir, "xdg-data");
  env.XDG_STATE_HOME = join(baseDir, "xdg-state");
  env.XDG_CACHE_HOME = join(baseDir, "xdg-cache");
  env.KVERIA_CONFIG_PATH = join(baseDir, "kveria-config");
  env.KVERIA_VAULT_PATH = join(baseDir, "kveria-vaults");
  env.KVERIA_DATA_PATH = join(baseDir, "kveria-data");
  env.KVERIA_STATE_PATH = join(baseDir, "kveria-state");
  env.KVERIA_CACHE_PATH = join(baseDir, "kveria-cache");
  env.KVERIA_DISABLE_HARDWARE_ACCELERATION = "1";
  return env;
}

async function launchDesktopApp(
  executablePath: string,
  env: Record<string, string>,
): Promise<{
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly pageErrors: string[];
}> {
  const app = await electron.launch({
    executablePath,
    args: [ELECTRON_ENTRY],
    cwd: REPO_ROOT,
    env,
    timeout: 30_000,
  });
  const page = await app.firstWindow({ timeout: 30_000 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  await page.waitForLoadState("domcontentloaded");
  return { app, page, pageErrors };
}

async function onboardingToQuickstart(page: Page): Promise<void> {
  await expect(
    page.getByRole("dialog", { name: "Kveria First-Launch Setup" }),
  ).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", { name: "Select your visual theme" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Light Paper" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("heading", { name: "How Your Vault Works" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Create Quickstart Vault" }).click();
  await expect(
    page.getByTestId("kveria-explorer-vault-switcher"),
  ).toContainText("Quickstart Vault");
}

function readProfileJson(baseDir: string): Record<string, unknown> | null {
  const profileFile = join(
    baseDir,
    "kveria-config",
    "profiles",
    "default",
    "profile.json",
  );
  if (!existsSync(profileFile)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(profileFile, "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

test.describe("Desktop Vault Restart Restore (Electron)", () => {
  test("restores the last opened Vault across two app sessions sharing XDG state", async () => {
    test.skip(
      process.env.KVERIA_SKIP_ELECTRON_E2E === "1",
      "Electron E2E explicitly disabled.",
    );
    const executablePath = resolveElectronExecutable();
    test.skip(
      executablePath === null,
      "Electron binary is not available in this environment.",
    );
    if (executablePath === null) {
      return;
    }
    expect(existsSync(ELECTRON_ENTRY)).toBe(true);

    const baseDir = mkdtempSync(join(tmpdir(), "kveria-restart-e2e-"));
    try {
      const env = makeIsolatedEnv(baseDir);
      const first = await launchDesktopApp(executablePath, env);
      await onboardingToQuickstart(first.page);
      await expect
        .poll(
          () => {
            const profile = readProfileJson(baseDir);
            return typeof profile?.activeVaultPath === "string"
              ? profile.activeVaultPath
              : null;
          },
          { timeout: 15_000 },
        )
        .not.toBeNull();
      const savedProfile = readProfileJson(baseDir);
      expect(savedProfile?.activeVaultId).toBe("quickstart-vault");
      const savedVaultPath = savedProfile?.activeVaultPath;
      expect(typeof savedVaultPath).toBe("string");
      if (typeof savedVaultPath !== "string") {
        throw new Error("Expected a saved activeVaultPath string.");
      }
      expect(existsSync(savedVaultPath)).toBe(true);
      expect(first.pageErrors).toEqual([]);
      await first.app.close();

      const second = await launchDesktopApp(executablePath, env);
      await expect(
        second.page.getByRole("dialog", { name: "Kveria First-Launch Setup" }),
      ).toHaveCount(0);
      await expect(
        second.page.getByRole("heading", { name: "No Vault Open" }),
      ).toHaveCount(0);
      await expect(
        second.page.getByTestId("kveria-explorer-vault-switcher"),
      ).toContainText("Quickstart Vault", { timeout: 20_000 });
      await expect(
        second.page.getByTestId("kveria-vault-explorer"),
      ).toBeVisible();
      expect(second.pageErrors).toEqual([]);
      await second.app.close();
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test("shows a localized recovery notice when the saved manifest is missing", async () => {
    test.skip(
      process.env.KVERIA_SKIP_ELECTRON_E2E === "1",
      "Electron E2E explicitly disabled.",
    );
    const executablePath = resolveElectronExecutable();
    test.skip(
      executablePath === null,
      "Electron binary is not available in this environment.",
    );
    if (executablePath === null) {
      return;
    }
    expect(existsSync(ELECTRON_ENTRY)).toBe(true);

    const baseDir = mkdtempSync(join(tmpdir(), "kveria-restart-missing-e2e-"));
    try {
      const env = makeIsolatedEnv(baseDir);
      const first = await launchDesktopApp(executablePath, env);
      await onboardingToQuickstart(first.page);
      await expect
        .poll(
          () => {
            const profile = readProfileJson(baseDir);
            return typeof profile?.activeVaultPath === "string"
              ? profile.activeVaultPath
              : null;
          },
          { timeout: 15_000 },
        )
        .not.toBeNull();
      const savedProfile = readProfileJson(baseDir);
      const manifestPath = savedProfile?.activeVaultPath;
      expect(typeof manifestPath).toBe("string");
      if (typeof manifestPath !== "string") {
        throw new Error("Expected a saved activeVaultPath string.");
      }
      expect(existsSync(manifestPath)).toBe(true);
      await first.app.close();

      rmSync(manifestPath, { force: true });

      const second = await launchDesktopApp(executablePath, env);
      await expect(
        second.page.getByRole("heading", { name: "No Vault Open" }),
      ).toBeVisible({ timeout: 20_000 });
      const notice = second.page.getByTestId("kveria-vault-restore-notice");
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(
        "Your last Vault manifest could not be found",
      );
      await expect(
        second.page.getByTestId("kveria-empty-recent-vault-quickstart-vault"),
      ).toBeVisible();
      await expect(
        second.page.getByRole("button", { name: "Open Vault Manifest" }),
      ).toBeVisible();
      const clearedProfile = readProfileJson(baseDir);
      expect(clearedProfile?.activeVaultId).toBeUndefined();
      expect(clearedProfile?.activeVaultPath).toBeUndefined();
      expect(clearedProfile?.recentVaultIds).toEqual(["quickstart-vault"]);
      expect(second.pageErrors).toEqual([]);
      await second.app.close();
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  });
});
