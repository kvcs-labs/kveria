import type { KveriaRendererBridge } from "@kveria/workbench-state";

/**
 * Host callbacks injected by the desktop composition layer into portable
 * workbench UI components. Unconfigured callbacks fail closed: missing bridges
 * resolve to `undefined` and external URLs are ignored.
 */
export interface WorkbenchUiHost {
  /** Returns the optional sandboxed preload bridge for the current window. */
  readonly getBridge?: () => KveriaRendererBridge | undefined;
  /** Opens an allow-listed external URL for a user-initiated link click. */
  readonly openExternalUrl?: (rawUrl: string) => void;
}

let activeHost: WorkbenchUiHost = {};

/**
 * Registers host bridge and external-link callbacks for portable workbench UI
 * components. Passing an empty host resets both callbacks to safe no-ops.
 *
 * @param host Host callback overrides from the desktop composition layer.
 */
export function configureWorkbenchUiHost(host: WorkbenchUiHost): void {
  activeHost = {
    ...(host.getBridge !== undefined ? { getBridge: host.getBridge } : {}),
    ...(host.openExternalUrl !== undefined
      ? { openExternalUrl: host.openExternalUrl }
      : {}),
  };
}

/**
 * Resolves the active preload bridge through the injected host callbacks.
 *
 * @returns Optional `KveriaRendererBridge`, or `undefined` when unconfigured.
 */
export function getWorkbenchUiBridge(): KveriaRendererBridge | undefined {
  return activeHost.getBridge?.();
}

/**
 * Opens an allow-listed external URL through the injected host callback,
 * ignoring requests while no host callback is configured.
 *
 * @param rawUrl Candidate external URL supplied by a user-initiated action.
 */
export function openWorkbenchUiExternalUrl(rawUrl: string): void {
  activeHost.openExternalUrl?.(rawUrl);
}
