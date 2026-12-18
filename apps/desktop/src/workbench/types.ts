import type { KveriaRendererBridge } from "@kveria/workbench-state";

export * from "@kveria/workbench-state";

/**
 * Safely reads the sandboxed Electron preload bridge (`window.kveria`) when
 * running inside Chromium / Electron, returning `undefined` in pure Node/Bun.
 *
 * @returns Optional `KveriaRendererBridge` exposed via `contextBridge`.
 */
export function getKveriaBridge(): KveriaRendererBridge | undefined {
  return (
    globalThis as {
      readonly window?: { readonly kveria?: KveriaRendererBridge };
    }
  ).window?.kveria;
}

/**
 * Opens an absolute external URL through the sandboxed Electron preload bridge
 * instead of allowing the renderer window to navigate away. Non-HTTP(S) and
 * `mailto:` URLs are ignored, and browser-only builds without the bridge treat
 * the request as a safe no-op.
 *
 * @param rawUrl Candidate external URL supplied by a user-initiated link click.
 */
export function openExternalUrlSafely(rawUrl: string): void {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return;
  }
  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "mailto:"
  ) {
    return;
  }
  const bridge = getKveriaBridge();
  if (bridge?.openExternalUrl === undefined) {
    return;
  }
  void bridge.openExternalUrl({ url: trimmed }).catch(() => undefined);
}
