import { describe, expect, test } from "bun:test";
import {
  CANVAS_SANDBOX_CHANNEL,
  CanvasSandboxBridge,
  isSafeCanvasMediaUrl,
  type CanvasSandboxBridgePolicy,
  type CanvasSandboxFrameTarget,
  type CanvasSandboxHostHandlers,
} from "../../packages/canvas/src/core.ts";

interface PostedMessage {
  readonly message: Record<string, unknown>;
  readonly targetOrigin: string;
}

function createHarness(
  policy: Partial<CanvasSandboxBridgePolicy> = {},
  handlers: CanvasSandboxHostHandlers = {},
  now?: () => number,
): {
  readonly frame: CanvasSandboxFrameTarget;
  readonly posted: PostedMessage[];
  readonly bridge: CanvasSandboxBridge;
  send(
    data: unknown,
    options?: { origin?: string; source?: unknown },
  ): ReturnType<CanvasSandboxBridge["handleMessage"]>;
} {
  const posted: PostedMessage[] = [];
  const frame: CanvasSandboxFrameTarget = {
    postMessage(message: unknown, targetOrigin: string) {
      posted.push({
        message: message as Record<string, unknown>,
        targetOrigin,
      });
    },
  };
  const bridge = new CanvasSandboxBridge({
    frame,
    policy: {
      nodeId: "node-1",
      capabilities: ["node.read", "node.write", "export.request"],
      timeoutMs: 50,
      ...policy,
    },
    handlers: {
      getNode: () => ({
        nodeId: "node-1",
        type: "demo.node",
        typeVersion: 1,
        data: { title: "Sandbox" },
        readOnly: false,
      }),
      updateNode: () => ({ ok: true }),
      ...handlers,
    },
    ...(now !== undefined ? { now } : {}),
  });
  const session = bridge.getSessionId();
  return {
    frame,
    posted,
    bridge,
    send(data, options = {}) {
      const raw =
        typeof data === "object" && data !== null && !Array.isArray(data)
          ? (data as Record<string, unknown>)
          : {};
      const payload = {
        channel: CANVAS_SANDBOX_CHANNEL,
        session,
        ...raw,
      };
      return bridge.handleMessage({
        data: payload,
        origin: options.origin ?? "null",
        source: "source" in options ? options.source : frame,
      });
    },
  };
}

async function waitForResponse(
  posted: PostedMessage[],
  id: string,
  timeoutMs = 500,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = posted.find(
      (item) => item.message.kind === "response" && item.message.id === id,
    );
    if (found !== undefined) {
      return found.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for response ${id}`);
}

function request(
  id: string,
  method: string,
  params: Record<string, unknown> = {},
): Record<string, unknown> {
  return { kind: "request", id, method, params };
}

describe("CanvasSandboxBridge protocol and security policy", () => {
  test("sends init with session/capabilities only and requires start + matching session", () => {
    const harness = createHarness();
    expect(harness.send(request("r1", "node.get")).code).toBe("NOT_READY");
    harness.bridge.start();
    expect(harness.posted[0]?.targetOrigin).toBe("*");
    expect(harness.posted[0]?.message).toMatchObject({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "event",
      event: "init",
      session: harness.bridge.getSessionId(),
      payload: {
        protocolVersion: 1,
        nodeId: "node-1",
        capabilities: ["export.request", "node.read", "node.write"],
      },
    });
    expect(JSON.stringify(harness.posted[0]?.message)).not.toContain("Sandbox");

    const wrongSession = harness.send({
      ...request("r2", "node.get"),
      session: "wrong-session",
    });
    expect(wrongSession.code).toBe("INVALID_SESSION");
  });

  test("allows granted node.get/node.update and denies ungranted vault/approval/media requests", async () => {
    const updatedPatches: Array<Record<string, unknown>> = [];
    const harness = createHarness(
      { capabilities: ["node.read", "node.write"] },
      {
        updateNode: (patch) => {
          updatedPatches.push(patch);
          return { ok: true };
        },
        vaultRead: () => ({ content: "secret" }),
        requestApproval: () => ({ approved: true }),
      },
    );
    harness.bridge.start();
    expect(harness.send(request("r1", "node.get")).accepted).toBe(true);
    const getResponse = await waitForResponse(harness.posted, "r1");
    expect(getResponse.ok).toBe(true);
    expect(getResponse.result).toMatchObject({
      nodeId: "node-1",
      type: "demo.node",
      data: { title: "Sandbox" },
    });

    expect(
      harness.send(request("r2", "node.update", { patch: { title: "Next" } }))
        .accepted,
    ).toBe(true);
    const updateResponse = await waitForResponse(harness.posted, "r2");
    expect(updateResponse.ok).toBe(true);
    expect(updatedPatches).toEqual([{ title: "Next" }]);

    const denied = harness.send(
      request("r3", "vault.read", { path: "notes/a.md" }),
    );
    expect(denied).toMatchObject({
      accepted: false,
      code: "CAPABILITY_DENIED",
      method: "vault.read",
    });
    const deniedResponse = await waitForResponse(harness.posted, "r3");
    expect(deniedResponse.ok).toBe(false);
    expect(deniedResponse.error).toMatchObject({
      code: "CAPABILITY_DENIED",
    });

    const deniedApproval = harness.send(
      request("r4", "approval.request", { title: "Run" }),
    );
    expect(deniedApproval.code).toBe("CAPABILITY_DENIED");
    const deniedMedia = harness.send(
      request("r5", "media.resolve", { path: "media/a.png" }),
    );
    expect(deniedMedia.code).toBe("CAPABILITY_DENIED");
  });

  test("enforces origin, source, channel, method, params and capability-safe paths", async () => {
    const vaultReads: string[] = [];
    const harness = createHarness(
      {
        capabilities: [
          "node.read",
          "vault.read",
          "media.read",
          "approval.request",
          "export.request",
        ],
      },
      {
        vaultRead: ({ path }) => {
          vaultReads.push(path);
          return { content: `read:${path}` };
        },
        resolveMedia: ({ path }) => ({
          url: `kveria-media://vault/notes/${path}`,
        }),
        requestApproval: ({ title }) => ({ approved: true, title }),
        requestExport: ({ format }) => ({ requested: format }),
      },
    );
    harness.bridge.start();
    expect(
      harness.send(request("origin", "node.get"), {
        origin: "https://evil.example",
      }).code,
    ).toBe("INVALID_ORIGIN");
    expect(
      harness.send(request("source", "node.get"), { source: {} }).code,
    ).toBe("INVALID_SOURCE");
    expect(
      harness.bridge.handleMessage({
        data: {
          ...request("channel", "node.get"),
          channel: "other",
          session: harness.bridge.getSessionId(),
        },
        origin: "null",
        source: harness.frame,
      }).code,
    ).toBe("INVALID_MESSAGE");
    const protoPayload = JSON.parse(
      `{"channel":"${CANVAS_SANDBOX_CHANNEL}","session":"${harness.bridge.getSessionId()}","kind":"request","id":"proto","method":"node.get","params":{},"__proto__":{"polluted":true}}`,
    ) as unknown;
    expect(
      harness.bridge.handleMessage({
        data: protoPayload,
        origin: "null",
        source: harness.frame,
      }).accepted,
    ).toBe(false);
    const unknown = harness.send(request("unknown", "window.eval", {}));
    expect(unknown.code).toBe("UNKNOWN_METHOD");
    expect((await waitForResponse(harness.posted, "unknown")).ok).toBe(false);

    const traversal = harness.send(
      request("traversal", "vault.read", { path: "../secret.md" }),
    );
    expect(traversal.accepted).toBe(true);
    const traversalResponse = await waitForResponse(
      harness.posted,
      "traversal",
    );
    expect(traversalResponse.error).toMatchObject({ code: "PATH_FORBIDDEN" });
    expect(vaultReads).toEqual([]);

    const absolute = harness.send(
      request("absolute", "media.resolve", { path: "/etc/passwd" }),
    );
    expect(absolute.accepted).toBe(true);
    expect(
      (await waitForResponse(harness.posted, "absolute")).error,
    ).toMatchObject({
      code: "PATH_FORBIDDEN",
    });

    expect(
      harness.send(request("vault", "vault.read", { path: "notes/a.md" }))
        .accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "vault")).result).toEqual({
      content: "read:notes/a.md",
    });
    expect(
      harness.send(request("media", "media.resolve", { path: "a.png" }))
        .accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "media")).result).toEqual({
      url: "kveria-media://vault/notes/a.png",
    });
    expect(
      harness.send(
        request("approval", "approval.request", { title: "Approve" }),
      ).accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "approval")).result).toEqual({
      approved: true,
      title: "Approve",
    });
    expect(
      harness.send(request("export", "export.request", { format: "png" }))
        .accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "export")).result).toEqual({
      requested: "png",
    });
    expect(isSafeCanvasMediaUrl("kveria-media://vault/notes/a.png")).toBe(true);
    expect(isSafeCanvasMediaUrl("https://evil.example/a.png")).toBe(false);
    expect(isSafeCanvasMediaUrl("kveria-media://vault/notes/../secret")).toBe(
      false,
    );
  });

  test("enforces payload limits, rate limits, handler errors, timeouts and disposal", async () => {
    let clock = 0;
    const harness = createHarness(
      {
        capabilities: ["node.read", "node.write", "approval.request"],
        maxPayloadBytes: 512,
        maxMessagesPerSecond: 2,
        timeoutMs: 25,
      },
      {
        updateNode: () => {
          throw new Error("rejected by host");
        },
        requestApproval: () => new Promise(() => undefined),
      },
      () => clock,
    );
    harness.bridge.start();
    const huge = harness.send(
      request("huge", "node.update", {
        patch: { text: "x".repeat(1000) },
      }),
    );
    expect(huge.code).toBe("PAYLOAD_TOO_LARGE");
    expect((await waitForResponse(harness.posted, "huge")).error).toMatchObject(
      {
        code: "PAYLOAD_TOO_LARGE",
      },
    );

    expect(
      harness.send(request("fail", "node.update", { patch: { a: 1 } }))
        .accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "fail")).error).toMatchObject(
      {
        code: "HANDLER_ERROR",
      },
    );

    expect(
      harness.send(request("slow", "approval.request", { title: "Slow" }))
        .accepted,
    ).toBe(true);
    expect((await waitForResponse(harness.posted, "slow")).error).toMatchObject(
      {
        code: "TIMEOUT",
      },
    );

    // Rate window already has messages at t=0; next 5 are rejected until window passes.
    const rate1 = harness.send(request("rate-1", "node.get"));
    expect(rate1.code).toBe("RATE_LIMITED");
    clock = 2000;
    expect(harness.send(request("ok", "node.get")).accepted).toBe(true);
    expect((await waitForResponse(harness.posted, "ok")).ok).toBe(true);

    harness.bridge.dispose();
    expect(harness.bridge.isDisposed).toBe(true);
    expect(harness.send(request("after", "node.get")).code).toBe("DISPOSED");
  });

  test("handles renderer error events, host notifications, and malformed messages safely", () => {
    const errors: string[] = [];
    let ready = false;
    const harness = createHarness(
      { capabilities: ["node.read"] },
      {
        onRendererError: (message) => errors.push(message),
        onRendererReady: () => {
          ready = true;
        },
      },
    );
    harness.bridge.start();
    expect(harness.send({ kind: "event", event: "ready" }).accepted).toBe(true);
    expect(ready).toBe(true);
    expect(
      harness.send({ kind: "event", event: "error", message: "boom" }).accepted,
    ).toBe(true);
    expect(errors).toEqual(["boom"]);

    harness.bridge.notify("node.updated", { title: "Updated" });
    const notification = harness.posted[harness.posted.length - 1]?.message;
    expect(notification).toMatchObject({
      channel: CANVAS_SANDBOX_CHANNEL,
      kind: "event",
      event: "node.updated",
      payload: { title: "Updated" },
    });

    expect(
      harness.bridge.handleMessage({
        data: "not-an-object",
        origin: "null",
        source: harness.frame,
      }).code,
    ).toBe("INVALID_MESSAGE");
    expect(harness.send(request("bad-id!", "node.get")).code).toBe(
      "INVALID_MESSAGE",
    );
  });
});
