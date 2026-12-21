import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createKveriaMainHost,
  createKveriaPreloadApi,
  IpcProtocolError,
  registerIpcHandlers,
  type IpcMainInvokeHandler,
  type IpcMainLike,
  type IpcRendererLike,
} from "../../apps/desktop/electron/index.ts";
import {
  WORKFLOW_ENGINE_VERSION,
  WORKFLOW_FORMAT,
  WORKFLOW_SCHEMA_VERSION,
} from "@kveria/workflow";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-workflow-trigger-ipc-"));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function createIpcPair() {
  const handlers = new Map<string, IpcMainInvokeHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  const ipcRenderer: IpcRendererLike = {
    async invoke(channel, payload) {
      const handler = handlers.get(channel);
      if (handler === undefined) {
        throw new Error(`No handler for channel: ${channel}`);
      }
      return await handler(
        { senderFrame: { url: "app://kveria/index.html" } },
        payload,
      );
    },
    on() {},
    removeListener() {},
  };
  return { ipcMain, ipcRenderer };
}

function makeDoc(id = "trigger-ipc-flow"): Record<string, unknown> {
  return {
    format: WORKFLOW_FORMAT,
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    engineVersion: WORKFLOW_ENGINE_VERSION,
    id,
    name: "Trigger IPC Flow",
    variables: [],
    runPolicy: {},
    nodes: [
      {
        id: "start",
        type: "core.start",
        typeVersion: 1,
        position: { x: 0, y: 0 },
        config: { value: "ok" },
      },
      {
        id: "end",
        type: "core.end",
        typeVersion: 1,
        position: { x: 200, y: 0 },
        config: {},
      },
    ],
    edges: [
      {
        id: "e1",
        source: "start",
        target: "end",
        kind: "data",
        sourcePort: "out",
        targetPort: "in",
      },
    ],
  };
}

async function expectIpcError(
  promise: Promise<unknown>,
  code: IpcProtocolError["code"],
): Promise<void> {
  try {
    await promise;
    throw new Error("Expected IpcProtocolError");
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IpcProtocolError);
    if (error instanceof IpcProtocolError) {
      expect(error.code).toBe(code);
    }
  }
}

describe("workflow trigger IPC contract", () => {
  test("creates, lists, pauses, resumes, cancels, deletes, and survives host restart with validated payloads", async () => {
    const tempDir = makeTempDir();
    const env = makeIsolatedEnv(tempDir);
    const host = createKveriaMainHost({
      env,
      watcherOptions: { enabled: false },
    });
    let triggerId = "";
    try {
      const pair = createIpcPair();
      registerIpcHandlers(pair.ipcMain, host);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const doc = makeDoc();
      const created = await api.createWorkflowTrigger({
        document: doc,
        kind: "schedule",
        name: "Hourly",
        config: {
          schedule: { type: "interval", everyMs: 3_600_000 },
          timezone: "UTC",
          catchUp: "skip",
        },
      });
      triggerId = created.trigger.triggerId;
      expect(created.trigger.state).toBe("active");
      expect(created.trigger.workflowId).toBe("trigger-ipc-flow");
      expect(created.trigger.nextFireAt).not.toBeNull();
      expect(created.generatedWebhookSecret).toBeUndefined();

      const listed = await api.listWorkflowTriggers({
        workflowId: "trigger-ipc-flow",
      });
      expect(listed.triggers).toHaveLength(1);
      expect(listed.triggers[0]?.triggerId).toBe(triggerId);

      const paused = await api.pauseWorkflowTrigger({ triggerId });
      expect(paused.trigger.state).toBe("paused");
      const resumed = await api.resumeWorkflowTrigger({ triggerId });
      expect(resumed.trigger.state).toBe("active");

      const cancelled = await api.cancelWorkflowTriggerRuns({ triggerId });
      expect(cancelled.cancelledRunIds).toEqual([]);

      const events = await api.listWorkflowTriggerEvents({ triggerId });
      expect(events.events).toEqual([]);

      await expectIpcError(
        api.createWorkflowTrigger({
          document: doc,
          kind: "schedule",
          config: {
            schedule: { type: "interval", everyMs: 100 },
            timezone: "UTC",
            catchUp: "skip",
          },
        }),
        "INVALID_PAYLOAD",
      );
      await expectIpcError(
        api.createWorkflowTrigger({
          document: doc,
          kind: "webhook",
          config: {
            path: "bad path",
            port: 0,
            secret: "short",
          },
        }),
        "INVALID_PAYLOAD",
      );
      await expectIpcError(
        api.listWorkflowTriggers({ workflowId: "../bad" }),
        "INVALID_IDENTIFIER",
      );
      await expectIpcError(
        api.pauseWorkflowTrigger({ triggerId: "../bad" }),
        "INVALID_IDENTIFIER",
      );
      await expectIpcError(
        api.listWorkflowTriggerEvents({ limit: 999 }),
        "INVALID_PAYLOAD",
      );

      const webhook = await api.createWorkflowTrigger({
        document: doc,
        kind: "webhook",
        config: {
          path: "/hooks/ipc",
          port: 0,
          secret: "ipc-webhook-secret-token-123",
        },
      });
      expect(webhook.trigger.listener?.bindAddress).toBe("127.0.0.1");
      expect(webhook.trigger.listener?.port).toBeGreaterThan(0);
      expect(webhook.generatedWebhookSecret).toBeUndefined();
      expect(JSON.stringify(webhook)).not.toContain(
        "ipc-webhook-secret-token-123",
      );
      await api.deleteWorkflowTrigger({
        triggerId: webhook.trigger.triggerId,
      });
      const generated = await api.createWorkflowTrigger({
        document: doc,
        kind: "webhook",
        config: { path: "/hooks/generated", port: 0 },
      });
      expect(generated.generatedWebhookSecret).toBeDefined();
      expect(generated.trigger.webhookSecretConfigured).toBe(true);
      expect(JSON.stringify(generated.trigger)).not.toContain(
        generated.generatedWebhookSecret,
      );
      await api.deleteWorkflowTrigger({
        triggerId: generated.trigger.triggerId,
      });
    } finally {
      host.dispose();
    }

    const reopened = createKveriaMainHost({
      env,
      watcherOptions: { enabled: false },
    });
    try {
      const pair = createIpcPair();
      registerIpcHandlers(pair.ipcMain, reopened);
      const api = createKveriaPreloadApi(pair.ipcRenderer);
      const listed = await api.listWorkflowTriggers();
      expect(
        listed.triggers.some((trigger) => trigger.triggerId === triggerId),
      ).toBe(true);
      const deleted = await api.deleteWorkflowTrigger({ triggerId });
      expect(deleted.deleted).toBe(true);
      expect((await api.listWorkflowTriggers()).triggers).toEqual([]);
    } finally {
      reopened.dispose();
    }
  });
});
