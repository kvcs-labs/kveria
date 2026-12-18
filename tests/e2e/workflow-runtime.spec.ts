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
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const ELECTRON_ENTRY = join(REPO_ROOT, "apps/desktop/dist/electron-main.mjs");

interface ErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

interface LaunchedDesktop {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly errors: ErrorTracker;
}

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
): Promise<LaunchedDesktop> {
  const app = await electron.launch({
    executablePath,
    args: [ELECTRON_ENTRY],
    cwd: REPO_ROOT,
    env,
    timeout: 30_000,
  });
  const page = await app.firstWindow({ timeout: 30_000 });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.waitForLoadState("domcontentloaded");
  return { app, page, errors: { consoleErrors, pageErrors } };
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

function buildSampleWorkflowText(): string {
  return `${JSON.stringify(
    {
      format: "kveria.workflow",
      schemaVersion: 1,
      engineVersion: 1,
      id: "workflow-e2e-sample",
      name: "Workflow E2E Sample",
      description: "Executes a validated .kvflow through Electron IPC.",
      variables: [{ name: "who", type: "string", required: true }],
      runPolicy: {
        maxDurationMs: 30_000,
        maxParallelNodes: 2,
        cacheEnabled: true,
      },
      nodes: [
        {
          id: "start",
          type: "core.start",
          typeVersion: 1,
          position: { x: 0, y: 0 },
          config: { variable: "who" },
        },
        {
          id: "upper",
          type: "core.transform",
          typeVersion: 1,
          position: { x: 160, y: 0 },
          config: { operation: "uppercase" },
        },
        {
          id: "end",
          type: "core.end",
          typeVersion: 1,
          position: { x: 320, y: 0 },
          config: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "start",
          target: "upper",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
        {
          id: "e2",
          source: "upper",
          target: "end",
          kind: "data",
          sourcePort: "out",
          targetPort: "in",
        },
      ],
    },
    null,
    2,
  )}\n`;
}

interface WorkflowBridgeResult {
  readonly createdRelativePath: string;
  readonly createdFilePath: string;
  readonly readContent: string;
  readonly valid: boolean;
  readonly startedRunId: string;
  readonly eventTypes: readonly string[];
  readonly completedEventPreview: string | null;
  readonly runStatus: string | null;
  readonly runOutput: unknown;
  readonly traceCount: number;
  readonly checkpointCompleted: readonly string[];
}

test.describe("Workflow runtime Electron E2E", () => {
  test("executes a sample .kvflow, streams events, and persists run history across restarts", async () => {
    test.setTimeout(90_000);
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
    const baseDir = mkdtempSync(join(tmpdir(), "kveria-workflow-e2e-"));
    try {
      const env = makeIsolatedEnv(baseDir);
      const sampleText = buildSampleWorkflowText();
      const first = await launchDesktopApp(executablePath, env);
      await onboardingToQuickstart(first.page);
      const result = await first.page.evaluate(
        async (serialized: string): Promise<WorkflowBridgeResult> => {
          const bridge = (
            window as unknown as {
              readonly kveria: {
                createWorkflow(request: unknown): Promise<{
                  readonly filePath: string;
                  readonly relativePath: string;
                }>;
                readWorkflow(request: unknown): Promise<{
                  readonly content: string;
                }>;
                validateWorkflow(request: unknown): Promise<{
                  readonly valid: boolean;
                }>;
                runWorkflow(request: unknown): Promise<{
                  readonly runId: string;
                }>;
                getWorkflowRun(request: unknown): Promise<{
                  readonly run: {
                    readonly status: string;
                    readonly output: unknown;
                    readonly nodeTraces: readonly unknown[];
                    readonly checkpoint: {
                      readonly completed: Readonly<Record<string, unknown>>;
                    } | null;
                  } | null;
                }>;
                onWorkflowEvent(
                  listener: (event: Record<string, unknown>) => void,
                ): () => void;
              };
            }
          ).kveria;
          const created = await bridge.createWorkflow({
            fileName: "sample-flow",
            content: serialized,
          });
          const read = await bridge.readWorkflow({
            filePath: created.filePath,
          });
          const validation = await bridge.validateWorkflow({
            document: read.content,
            requireRegisteredNodeTypes: true,
          });
          const events: Array<Record<string, unknown>> = [];
          const terminal: {
            resolve: ((event: Record<string, unknown>) => void) | null;
          } = { resolve: null };
          let startedRunId: string | null = null;
          const terminalEventPromise = new Promise<Record<string, unknown>>(
            (resolvePromise) => {
              terminal.resolve = resolvePromise;
            },
          );
          const unsubscribe = bridge.onWorkflowEvent((event) => {
            events.push(event);
            const type = event.type;
            if (
              startedRunId !== null &&
              event.runId === startedRunId &&
              (type === "run_completed" ||
                type === "run_failed" ||
                type === "run_cancelled")
            ) {
              terminal.resolve?.(event);
            }
          });
          const started = await bridge.runWorkflow({
            document: read.content,
            inputs: { who: "Kveria" },
            seed: 11,
          });
          startedRunId = started.runId;
          const alreadyTerminal = events.find(
            (event) =>
              event.runId === startedRunId &&
              (event.type === "run_completed" ||
                event.type === "run_failed" ||
                event.type === "run_cancelled"),
          );
          if (alreadyTerminal !== undefined) {
            terminal.resolve?.(alreadyTerminal);
          }
          await Promise.race([
            terminalEventPromise,
            new Promise<never>((_resolve, reject) => {
              setTimeout(
                () =>
                  reject(
                    new Error("Timed out waiting for run terminal event."),
                  ),
                15_000,
              );
            }),
          ]);
          const fetched = await bridge.getWorkflowRun({
            runId: startedRunId,
          });
          unsubscribe();
          const completedEvent = events.find(
            (event) =>
              event.runId === startedRunId && event.type === "run_completed",
          );
          const completed = fetched.run?.checkpoint?.completed ?? {};
          return {
            createdRelativePath: created.relativePath,
            createdFilePath: created.filePath,
            readContent: read.content,
            valid: validation.valid,
            startedRunId,
            eventTypes: events
              .filter((event) => event.runId === startedRunId)
              .map((event) => String(event.type)),
            completedEventPreview:
              typeof completedEvent?.outputPreview === "string"
                ? completedEvent.outputPreview
                : null,
            runStatus: fetched.run?.status ?? null,
            runOutput: fetched.run?.output ?? null,
            traceCount: fetched.run?.nodeTraces.length ?? 0,
            checkpointCompleted: Object.keys(completed).sort(),
          };
        },
        sampleText,
      );
      expect(result.createdRelativePath).toBe("sample-flow.kvflow");
      expect(existsSync(result.createdFilePath)).toBe(true);
      expect(readFileSync(result.createdFilePath, "utf8")).toBe(sampleText);
      expect(result.valid).toBe(true);
      expect(result.runStatus).toBe("completed");
      expect(result.runOutput).toBe("KVERIA");
      expect(result.traceCount).toBe(3);
      expect(result.checkpointCompleted).toEqual(["end", "start", "upper"]);
      expect(result.eventTypes).toContain("run_started");
      expect(result.eventTypes).toContain("node_started");
      expect(result.eventTypes).toContain("node_completed");
      expect(result.eventTypes).toContain("run_completed");
      expect(result.completedEventPreview).toContain("KVERIA");
      const workflowDb = join(
        baseDir,
        "kveria-state",
        "workflows",
        "workflows.sqlite",
      );
      expect(existsSync(workflowDb)).toBe(true);
      expect(first.errors.consoleErrors).toEqual([]);
      expect(first.errors.pageErrors).toEqual([]);
      await first.app.close();

      const second = await launchDesktopApp(executablePath, env);
      await expect(
        second.page.getByRole("dialog", { name: "Kveria First-Launch Setup" }),
      ).toHaveCount(0);
      await expect(
        second.page.getByTestId("kveria-explorer-vault-switcher"),
      ).toContainText("Quickstart Vault", { timeout: 20_000 });
      const persisted = await second.page.evaluate(async (runId: string) => {
        const bridge = (
          window as unknown as {
            readonly kveria: {
              getWorkflowRun(request: unknown): Promise<{
                readonly run: {
                  readonly status: string;
                  readonly output: unknown;
                  readonly nodeTraces: readonly unknown[];
                } | null;
              }>;
            };
          }
        ).kveria;
        const fetched = await bridge.getWorkflowRun({ runId });
        return {
          status: fetched.run?.status ?? null,
          output: fetched.run?.output ?? null,
          traceCount: fetched.run?.nodeTraces.length ?? 0,
        };
      }, result.startedRunId);
      expect(persisted.status).toBe("completed");
      expect(persisted.output).toBe("KVERIA");
      expect(persisted.traceCount).toBe(3);
      expect(second.errors.consoleErrors).toEqual([]);
      expect(second.errors.pageErrors).toEqual([]);
      await second.app.close();
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  });
});
