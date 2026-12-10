import type { EnvMap } from "@kveria/core";

/** Options controlling Electron GPU hardware acceleration resolution. */
export interface GpuAccelerationOptions {
  readonly env?: EnvMap;
  readonly profileHardwareAcceleration?: boolean;
  readonly platform?: NodeJS.Platform;
}

/** Single Chromium command-line switch entry applied before `app.whenReady()`. */
export interface ChromiumSwitchEntry {
  readonly name: string;
  readonly value?: string;
}

/** Resolved hardware acceleration configuration and Chromium switches. */
export interface GpuAccelerationConfig {
  readonly hardwareAccelerationEnabled: boolean;
  readonly optOutReason: "none" | "env" | "profile";
  readonly platform: NodeJS.Platform;
  readonly waylandDetected: boolean;
  readonly switches: readonly ChromiumSwitchEntry[];
}

/** Runtime GPU feature status summary returned by `kveria:app:getGpuStatus`. */
export interface GpuStatusSummary {
  readonly hardwareAccelerationEnabled: boolean;
  readonly compositing: string;
  readonly webgl: string;
  readonly videoDecode: string;
  readonly vulkan: string;
  readonly platform: NodeJS.Platform;
  readonly switchesApplied: readonly string[];
}

/** Minimal Electron `app` subset required for GPU switch injection and querying. */
export interface ElectronGpuAppLike {
  readonly commandLine?: {
    appendSwitch(switchName: string, value?: string): void;
  };
  disableHardwareAcceleration?(): void;
  getGPUFeatureStatus?(): Record<string, unknown>;
}

/**
 * Resolves Electron hardware acceleration settings from environment variables
 * and optional persisted user profile preferences.
 *
 * Hardware acceleration is **enabled by default** (`hardwareAccelerationEnabled: true`).
 * Opt-out occurs ONLY when `env.KVERIA_DISABLE_HARDWARE_ACCELERATION === "1"`
 * or `profileHardwareAccel === false`.
 *
 * @param env Environment variable dictionary (defaults to `process.env`).
 * @param profileHardwareAccel Optional boolean from persisted `ProfileConfig.hardwareAcceleration` or options object.
 * @param platformOverride Optional OS platform override (defaults to `process.platform`).
 * @returns Immutable `GpuAccelerationConfig` describing active GPU switches.
 */
export function resolveGpuAccelerationConfig(
  env: EnvMap = process.env,
  profileHardwareAccel?: boolean | Omit<GpuAccelerationOptions, "env">,
  platformOverride?: NodeJS.Platform,
): GpuAccelerationConfig {
  const optionsObj =
    typeof profileHardwareAccel === "object" && profileHardwareAccel !== null
      ? profileHardwareAccel
      : undefined;
  const profileFlag =
    typeof profileHardwareAccel === "boolean"
      ? profileHardwareAccel
      : optionsObj?.profileHardwareAcceleration;
  const platform = platformOverride ?? optionsObj?.platform ?? process.platform;

  const waylandDisplay = env.WAYLAND_DISPLAY?.trim() ?? "";
  const waylandDetected = waylandDisplay.length > 0;

  if (env.KVERIA_DISABLE_HARDWARE_ACCELERATION === "1") {
    return {
      hardwareAccelerationEnabled: false,
      optOutReason: "env",
      platform,
      waylandDetected,
      switches: [],
    };
  }

  if (profileFlag === false) {
    return {
      hardwareAccelerationEnabled: false,
      optOutReason: "profile",
      platform,
      waylandDetected,
      switches: [],
    };
  }

  const switches: ChromiumSwitchEntry[] = [];
  if (platform === "linux") {
    switches.push(
      { name: "enable-gpu-rasterization" },
      { name: "enable-zero-copy" },
      { name: "ozone-platform-hint", value: "auto" },
    );
    if (waylandDetected) {
      switches.push({
        name: "enable-features",
        value: "UseOzonePlatform,WaylandWindowDecorations",
      });
    }
  }

  return {
    hardwareAccelerationEnabled: true,
    optOutReason: "none",
    platform,
    waylandDetected,
    switches,
  };
}

/**
 * Safely applies resolved Chromium GPU switches to Electron's `app.commandLine`
 * before `app.whenReady()` resolves. Never invokes `app.disableHardwareAcceleration()`
 * unless hardware acceleration was explicitly opted out.
 *
 * @param appLike Electron `app` instance or mock.
 * @param config Resolved `GpuAccelerationConfig`.
 * @returns Ordered list of Chromium switch strings applied to `appLike`.
 */
export function applyElectronHardwareAccelerationSwitches(
  appLike: ElectronGpuAppLike | undefined,
  config: GpuAccelerationConfig,
): readonly string[] {
  if (!config.hardwareAccelerationEnabled) {
    appLike?.disableHardwareAcceleration?.();
    return [];
  }

  const applied: string[] = [];
  for (const entry of config.switches) {
    if (entry.value !== undefined) {
      appLike?.commandLine?.appendSwitch(entry.name, entry.value);
      applied.push(`${entry.name}=${entry.value}`);
    } else {
      appLike?.commandLine?.appendSwitch(entry.name);
      applied.push(entry.name);
    }
  }
  return applied;
}

function readGpuFeatureString(
  statusMap: Record<string, unknown>,
  keys: readonly string[],
  fallback: string,
): string {
  for (const key of keys) {
    const val = statusMap[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

/**
 * Queries Electron's `app.getGPUFeatureStatus()` (when available) and produces
 * a normalized `GpuStatusSummary` for IPC inspection.
 *
 * @param appLike Electron `app` instance or mock.
 * @param config Resolved `GpuAccelerationConfig`.
 * @param switchesApplied Switch strings returned by `applyElectronHardwareAccelerationSwitches`.
 * @returns Normalized `GpuStatusSummary`.
 */
export function collectGpuStatusSummary(
  appLike: ElectronGpuAppLike | undefined,
  config: GpuAccelerationConfig,
  switchesApplied: readonly string[] = [],
): GpuStatusSummary {
  let rawStatus: Record<string, unknown> = {};
  if (typeof appLike?.getGPUFeatureStatus === "function") {
    try {
      const candidate = appLike.getGPUFeatureStatus();
      if (
        typeof candidate === "object" &&
        candidate !== null &&
        !Array.isArray(candidate)
      ) {
        rawStatus = candidate;
      }
    } catch {
      rawStatus = {};
    }
  }

  const defaultValue = config.hardwareAccelerationEnabled
    ? "enabled"
    : "disabled_off";

  return {
    hardwareAccelerationEnabled: config.hardwareAccelerationEnabled,
    compositing: readGpuFeatureString(
      rawStatus,
      ["gpu_compositing", "compositing"],
      defaultValue,
    ),
    webgl: readGpuFeatureString(rawStatus, ["webgl", "webgl2"], defaultValue),
    videoDecode: readGpuFeatureString(
      rawStatus,
      ["video_decode", "videoDecode"],
      defaultValue,
    ),
    vulkan: readGpuFeatureString(rawStatus, ["vulkan"], "unavailable"),
    platform: config.platform,
    switchesApplied: [...switchesApplied],
  };
}
