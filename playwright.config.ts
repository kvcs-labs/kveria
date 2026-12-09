import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

/** Default NixOS system Chromium binary path checked when no override env var is set. */
export const SYSTEM_CHROMIUM_EXECUTABLE_PATH =
  "/run/current-system/sw/bin/google-chrome";

/**
 * Resolves the Chromium executable path for Playwright launches, checking
 * `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, then `/run/current-system/sw/bin/google-chrome`,
 * and falling back to `undefined` so Playwright uses its managed browser on CI.
 *
 * @returns Chromium executable path or `undefined` to use Playwright's default browser.
 */
export function resolveChromiumExecutablePath(): string | undefined {
  const envOverride = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envOverride !== undefined && envOverride.length > 0) {
    return envOverride;
  }
  if (existsSync(SYSTEM_CHROMIUM_EXECUTABLE_PATH)) {
    return SYSTEM_CHROMIUM_EXECUTABLE_PATH;
  }
  return undefined;
}

function buildWebServerEnv(port: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  env.KVERIA_E2E_PORT = port;
  return env;
}

const E2E_PORT = process.env.KVERIA_E2E_PORT?.trim() || "4179";
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
const CHROMIUM_EXECUTABLE_PATH = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: E2E_BASE_URL,
    viewport: { width: 1360, height: 960 },
    headless: true,
    launchOptions: {
      ...(CHROMIUM_EXECUTABLE_PATH !== undefined
        ? { executablePath: CHROMIUM_EXECUTABLE_PATH }
        : {}),
      args: ["--no-sandbox", "--disable-gpu"],
    },
  },
  webServer: {
    command: "exec bun run scripts/e2e-harness.ts",
    url: E2E_BASE_URL,
    env: buildWebServerEnv(E2E_PORT),
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 3000 },
    timeout: 60_000,
  },
});
