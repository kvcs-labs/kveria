/**
 * Electron BrowserWindow sandbox security invariants and Content Security Policy
 * defaults for Kveria desktop renderer windows.
 */

/** Immutable baseline `webPreferences` required for every Electron renderer. */
export const ELECTRON_SANDBOX_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
} as const;

/** Type describing the mandatory Electron renderer sandbox flags. */
export type ElectronSandboxWebPreferences =
  typeof ELECTRON_SANDBOX_WEB_PREFERENCES;

/** Strict Content Security Policy prohibiting inline scripts and object/base-uri hijacks. */
export const DEFAULT_DESKTOP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' kveria-media: data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' kveria-media:",
  "worker-src 'self'",
  "frame-src 'self' kveria-plugin-asset:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");

const FORBIDDEN_TRUTHY_FLAGS = [
  "nodeIntegrationInWorker",
  "nodeIntegrationInSubFrames",
  "experimentalFeatures",
  "enableRemoteModule",
  "webviewTag",
] as const;

/**
 * Validates that an Electron `webPreferences` configuration satisfies every
 * mandatory renderer sandbox invariant at runtime before window creation.
 *
 * @param prefs Candidate `webPreferences` object passed to `BrowserWindow`.
 * @throws {Error} If `prefs` is not a plain object or weakens any security flag.
 */
export function assertSandboxWebPreferences(
  prefs: unknown,
): asserts prefs is ElectronSandboxWebPreferences &
  Readonly<Record<string, unknown>> {
  if (typeof prefs !== "object" || prefs === null || Array.isArray(prefs)) {
    throw new Error(
      "Electron webPreferences must be a non-null configuration object.",
    );
  }

  const record = prefs as Record<string, unknown>;
  const violations: string[] = [];

  if (record.contextIsolation !== true) {
    violations.push("contextIsolation must be true");
  }
  if (record.sandbox !== true) {
    violations.push("sandbox must be true");
  }
  if (record.nodeIntegration !== false) {
    violations.push("nodeIntegration must be false");
  }
  if (record.webSecurity !== true) {
    violations.push("webSecurity must be true");
  }
  if (record.allowRunningInsecureContent !== false) {
    violations.push("allowRunningInsecureContent must be false");
  }

  for (const flag of FORBIDDEN_TRUTHY_FLAGS) {
    if (record[flag] === true) {
      violations.push(`${flag} must not be enabled`);
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `Electron sandbox webPreferences violation: ${violations.join("; ")}.`,
    );
  }
}
