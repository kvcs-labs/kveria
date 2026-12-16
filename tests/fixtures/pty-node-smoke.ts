import { join } from "node:path";
import { createPtySessionManager } from "../../apps/desktop/electron/pty/pty-manager.ts";

interface NodeSmokeExitEvent {
  readonly exitCode: number;
  readonly signal?: number;
}

const workDir = process.argv[2] ?? process.cwd();
const helperPath = process.argv[3] ?? join(workDir, "helper.cjs");

let output = "";
let exitEvent: NodeSmokeExitEvent | null = null;

const manager = createPtySessionManager({
  env: {
    HOME: workDir,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
  },
  defaultCwd: workDir,
  profileGrantMode: "allow",
  onData: (event) => {
    output += event.data;
  },
  onExit: (event) => {
    exitEvent = {
      exitCode: event.exitCode,
      ...(event.signal !== undefined ? { signal: event.signal } : {}),
    };
  },
});

async function waitFor(
  condition: () => boolean,
  label: string,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for ${label}; output=${JSON.stringify(output)}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

try {
  const opened = await manager.openSession({
    command: process.execPath,
    args: [helperPath],
    cols: 80,
    rows: 24,
  });
  await waitFor(() => output.includes("READY"), "helper readiness");
  manager.writeSession({
    sessionId: opened.sessionId,
    data: "ping\n",
  });
  await waitFor(() => output.includes("ECHO:ping"), "helper echo");
  manager.resizeSession({
    sessionId: opened.sessionId,
    cols: 100,
    rows: 30,
  });
  await waitFor(() => output.includes("RESIZE:100x30"), "resize event");
  manager.writeSession({
    sessionId: opened.sessionId,
    data: "exit\n",
  });
  await waitFor(() => exitEvent !== null, "process exit");
  process.stdout.write(
    `${JSON.stringify({ pid: opened.pid, output, exit: exitEvent })}\n`,
  );
} finally {
  manager.disposeAll();
}
