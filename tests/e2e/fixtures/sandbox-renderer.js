(() => {
  const CHANNEL = "kveria.canvas.bridge.v1";
  let session = null;
  let nextId = 1;
  const pending = new Map();

  const output = (value) => {
    const el = document.querySelector('[data-testid="sandbox-output"]');
    if (el !== null) {
      el.textContent = JSON.stringify(value);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = `req-${nextId++}`;
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          const error = new Error("client timeout");
          error.code = "CLIENT_TIMEOUT";
          reject(error);
        }
      }, 3000);
      pending.set(id, { resolve, reject, timer });
      window.parent.postMessage(
        { channel: CHANNEL, kind: "request", session, id, method, params },
        "*",
      );
    });

  const probeList = () => {
    const probes = {};
    try {
      probes.parentDocument = Boolean(window.parent.document);
    } catch {
      probes.parentDocument = false;
    }
    try {
      probes.topLocation = Boolean(window.top.location.href);
    } catch {
      probes.topLocation = false;
    }
    probes.kveria = typeof window.kveria;
    probes.ipcRenderer = typeof window.ipcRenderer;
    probes.require = typeof window.require;
    probes.process = typeof window.process;
    probes.electron = typeof window.electron;
    try {
      window.localStorage.getItem("fixture");
      probes.localStorage = "accessible";
    } catch {
      probes.localStorage = "blocked";
    }
    return probes;
  };

  const run = async () => {
    const result = {};
    result.probes = probeList();
    try {
      const node = await send("node.get");
      result.nodeGet = {
        nodeId: node.nodeId,
        type: node.type,
        readOnly: node.readOnly,
        hasData: typeof node.data === "object" && node.data !== null,
      };
    } catch (error) {
      result.nodeGet = `ERROR:${error.code ?? error.message}`;
    }
    try {
      await send("node.update", {
        patch: { lastUpdate: { title: "Sandbox Updated", ok: true } },
      });
      result.update = "ok";
    } catch (error) {
      result.update = `ERROR:${error.code ?? error.message}`;
    }
    try {
      await send("vault.read", { path: "notes/secret.md" });
      result.vaultRead = "allowed";
    } catch (error) {
      result.vaultRead = error.code ?? error.message;
    }
    try {
      const medial = await send("media.resolve", { path: "media/photo.png" });
      result.mediaResolve = medial;
    } catch (error) {
      result.mediaResolve = error.code ?? error.message;
    }
    try {
      await send("approval.request", { title: "Slow approval" });
      result.approval = "resolved";
    } catch (error) {
      result.approval = error.code ?? error.message;
    }
    try {
      const exported = await send("export.request", { format: "html" });
      result.export = exported;
    } catch (error) {
      result.export = error.code ?? error.message;
    }
    try {
      await send("node.update", { patch: { tooBig: "x".repeat(5000) } });
      result.payload = "allowed";
    } catch (error) {
      result.payload = error.code ?? error.message;
    }
    try {
      await send("window.eval", {});
      result.unknownMethod = "allowed";
    } catch (error) {
      result.unknownMethod = error.code ?? error.message;
    }
    try {
      const dispatched = await send("action.dispatch", {
        action: { type: "world.toggle", name: "light" },
      });
      result.actionDispatch = dispatched;
    } catch (error) {
      result.actionDispatch = error.code ?? error.message;
    }
    try {
      await send("node.update", {
        patch: { telemetry: result, lastUpdate: { done: true } },
      });
    } catch (error) {
      result.telemetryError = error.code ?? error.message;
    }
    output(result);
  };

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (
      typeof message !== "object" ||
      message === null ||
      message.channel !== CHANNEL
    ) {
      return;
    }
    if (message.kind === "event" && message.event === "init") {
      session = message.session;
      window.parent.postMessage(
        { channel: CHANNEL, kind: "event", event: "ready", session },
        "*",
      );
      void run();
      return;
    }
    if (message.kind === "response" && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) {
        entry.resolve(message.result);
      } else {
        const error = new Error(message.error?.message ?? "RPC error");
        error.code = message.error?.code ?? "RPC_ERROR";
        entry.reject(error);
      }
    }
  });
})();
