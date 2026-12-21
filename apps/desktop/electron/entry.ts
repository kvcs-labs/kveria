import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyElectronHardwareAccelerationSwitches,
  resolveGpuAccelerationConfig,
} from "./gpu-config.ts";
import { launchElectronApp, type ElectronModuleLike } from "./main.ts";
import { KVERIA_MEDIA_SCHEME } from "./protocols/media-protocol.ts";
import {
  KVERIA_PLUGIN_ASSET_SCHEME,
  KVERIA_PLUGIN_ASSET_SCHEME_PRIVILEGES,
} from "./protocols/plugin-asset-protocol.ts";
import { createXdgPersistenceStore } from "@kveria/host-services";

const require = createRequire(import.meta.url);
const electronMod = require("electron") as ElectronModuleLike;
electronMod.protocol?.registerSchemesAsPrivileged?.([
  {
    scheme: KVERIA_MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: KVERIA_PLUGIN_ASSET_SCHEME,
    privileges: KVERIA_PLUGIN_ASSET_SCHEME_PRIVILEGES,
  },
]);
const store = createXdgPersistenceStore(process.env);

let persistedHardwareAcceleration: boolean | undefined;
try {
  persistedHardwareAcceleration =
    store.readProfile("default")?.hardwareAcceleration;
} catch {
  persistedHardwareAcceleration = undefined;
}

const gpuConfig = resolveGpuAccelerationConfig(
  process.env,
  persistedHardwareAcceleration,
);
const switchesApplied = applyElectronHardwareAccelerationSwitches(
  electronMod.app,
  gpuConfig,
);

async function bootstrap(): Promise<void> {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  await launchElectronApp({
    width: 1380,
    height: 900,
    preloadPath: join(currentDir, "preload.cjs"),
    rendererEntryPath: join(currentDir, "index.html"),
    gpuConfig,
    switchesApplied,
    hostOptions: { store },
    electronImporter: () => Promise.resolve(electronMod),
  });
}

void bootstrap().catch((error: unknown) => {
  const message =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`Kveria desktop startup failed: ${message}\n`);
  electronMod.app.quit();
});
