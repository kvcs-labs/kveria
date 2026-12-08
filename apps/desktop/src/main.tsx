import { createRoot } from "react-dom/client";
import { KveriaApp } from "./app.tsx";
import { workbenchStore } from "./store.ts";

/** Hardened Electron BrowserWindow security configuration enforced by Kveria main process. */
export const ELECTRON_SANDBOX_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
} as const;

/**
 * Mounts the React 19 desktop workbench onto the target DOM container.
 *
 * @param container Root DOM element (`#root`).
 */
export function mountKveriaDesktop(container: HTMLElement): void {
  const root = createRoot(container);
  root.render(<KveriaApp store={workbenchStore} />);
}

if (typeof document !== "undefined") {
  const target = document.getElementById("root");
  if (target !== null) {
    mountKveriaDesktop(target);
  }
}
