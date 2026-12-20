import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve, sep } from "node:path";
import {
  copyNodePtyRuntimeToDesktopDist,
  resolveElectronBinary,
  runNodePtyElectronSmoke,
  validateNodePtyInstallation,
  verifyNodePtyRuntimeLoad,
} from "./node-pty-runtime.ts";

const ROOT = import.meta.dir + "/..";

async function bundleEntry(
  entrypoint: string,
  outdir: string,
  target: "bun" | "browser" | "node" = "bun",
  external: readonly string[] = [],
  format: "esm" | "cjs" | "iife" = "esm",
  naming?: string,
): Promise<void> {
  mkdirSync(outdir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [entrypoint],
    outdir,
    target,
    format,
    minify: false,
    external: [...external],
    ...(naming !== undefined ? { naming } : {}),
  });
  if (!result.success) {
    for (const log of result.logs) {
      console.error(log.message);
    }
    throw new Error(`Build failed for ${entrypoint}`);
  }
}

await bundleEntry(
  `${ROOT}/packages/core/src/index.ts`,
  `${ROOT}/packages/core/dist`,
  "bun",
  ["fzf"],
);
await bundleEntry(
  `${ROOT}/packages/panel-wm/src/index.ts`,
  `${ROOT}/packages/panel-wm/dist`,
  "bun",
  [],
);
await bundleEntry(
  `${ROOT}/packages/desktop-ipc/src/index.ts`,
  `${ROOT}/packages/desktop-ipc/dist`,
  "bun",
  [
    "@kveria/agent",
    "@kveria/canvas/core",
    "@kveria/core",
    "@kveria/host-services",
    "@kveria/plugin-host",
    "@kveria/reader",
    "@kveria/retrieval",
    "@kveria/storage",
    "@kveria/workflow/core",
  ],
);
await bundleEntry(
  `${ROOT}/packages/desktop-ipc/src/ipc-channels.ts`,
  `${ROOT}/packages/desktop-ipc/dist`,
  "bun",
  [],
);
await bundleEntry(
  `${ROOT}/packages/canvas-surface/src/index.ts`,
  `${ROOT}/packages/canvas-surface/dist`,
  "browser",
  ["react", "react-dom", "@vectojs/core", "@vectojs/graph-layout"],
);
await bundleEntry(
  `${ROOT}/packages/canvas/src/core.ts`,
  `${ROOT}/packages/canvas/dist`,
  "browser",
  ["@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/canvas/src/index.ts`,
  `${ROOT}/packages/canvas/dist`,
  "browser",
  [
    "react",
    "react-dom",
    "@xyflow/react",
    "perfect-freehand",
    "@vectojs/core",
    "@kveria/canvas-surface",
    "@kveria/core",
  ],
  "esm",
  "index.js",
);
await bundleEntry(
  `${ROOT}/packages/workflow/src/core.ts`,
  `${ROOT}/packages/workflow/dist`,
  "browser",
  ["@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/workflow/src/index.ts`,
  `${ROOT}/packages/workflow/dist`,
  "bun",
  ["@kveria/core", "@kveria/storage", "bun:sqlite", "node:sqlite"],
);
await bundleEntry(
  `${ROOT}/packages/workflow/src/ui/index.ts`,
  `${ROOT}/packages/workflow/dist/ui`,
  "browser",
  [
    "react",
    "react-dom",
    "@xyflow/react",
    "@kveria/core",
    "@kveria/canvas/core",
    "@kveria/canvas",
  ],
  "esm",
  "index.js",
);
await bundleEntry(
  `${ROOT}/packages/vault-graph/src/index.ts`,
  `${ROOT}/packages/vault-graph/dist`,
  "browser",
  [
    "react",
    "react-dom",
    "@vectojs/core",
    "@vectojs/graph-layout",
    "@kveria/canvas",
    "@kveria/canvas-surface",
    "@kveria/core",
  ],
);
await bundleEntry(
  `${ROOT}/packages/plugin-sdk/src/index.ts`,
  `${ROOT}/packages/plugin-sdk/dist`,
  "bun",
  ["@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/workbench-state/src/index.ts`,
  `${ROOT}/packages/workbench-state/dist`,
  "browser",
  [
    "react",
    "react-dom",
    "zustand",
    "@kveria/agent",
    "@kveria/canvas",
    "@kveria/core",
    "@kveria/editor",
    "@kveria/panel-wm",
    "@kveria/reader",
    "@kveria/retrieval",
    "@kveria/storage",
    "@kveria/terminal",
    "@kveria/vault-graph",
    "@kveria/workflow",
    "@kveria/workflow/core",
  ],
);
await bundleEntry(
  `${ROOT}/packages/workbench-ui/src/index.ts`,
  `${ROOT}/packages/workbench-ui/dist`,
  "browser",
  [
    "react",
    "react-dom",
    "lucide-react",
    "unicode-emoji-json/data-by-emoji.json",
    "@kveria/core",
    "@kveria/editor",
    "@kveria/retrieval",
    "@kveria/storage",
    "@kveria/terminal",
    "@kveria/workbench-state",
  ],
);
await bundleEntry(
  `${ROOT}/packages/storage/src/index.ts`,
  `${ROOT}/packages/storage/dist`,
  "bun",
  [
    "@kveria/canvas/core",
    "@kveria/core",
    "@kvcs/core",
    "bun:sqlite",
    "node:sqlite",
  ],
);
await bundleEntry(
  `${ROOT}/packages/retrieval/src/index.ts`,
  `${ROOT}/packages/retrieval/dist`,
  "bun",
  ["@kveria/core", "@kveria/storage"],
);
await bundleEntry(
  `${ROOT}/packages/plugin-host/src/index.ts`,
  `${ROOT}/packages/plugin-host/dist`,
  "bun",
  ["@kveria/canvas/core", "@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/agent/src/index.ts`,
  `${ROOT}/packages/agent/dist`,
  "bun",
  [
    "@kveria/canvas/core",
    "@kveria/core",
    "@kveria/storage",
    "@kveria/retrieval",
    "@kveria/plugin-host",
    "@kveria/workflow",
    "@agentclientprotocol/sdk",
  ],
);
await bundleEntry(
  `${ROOT}/packages/mcp/src/index.ts`,
  `${ROOT}/packages/mcp/dist`,
  "bun",
  [
    "@kveria/canvas/core",
    "@kveria/core",
    "@kveria/storage",
    "@kveria/retrieval",
    "@kveria/workflow",
    "@modelcontextprotocol/sdk",
    "zod",
  ],
);
await bundleEntry(
  `${ROOT}/packages/editor/src/index.ts`,
  `${ROOT}/packages/editor/dist`,
  "browser",
  ["react", "react-dom", "@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/reader/src/index.ts`,
  `${ROOT}/packages/reader/dist`,
  "browser",
  ["react", "react-dom", "@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/ebook-parser/src/index.ts`,
  `${ROOT}/packages/ebook-parser/dist`,
  "bun",
  ["@kveria/reader", "@xmldom/xmldom", "rebook"],
);
await bundleEntry(
  `${ROOT}/packages/host-services/src/index.ts`,
  `${ROOT}/packages/host-services/dist`,
  "bun",
  ["@kveria/agent", "@kveria/core", "@kveria/plugin-host"],
);
await bundleEntry(
  `${ROOT}/packages/terminal/src/index.ts`,
  `${ROOT}/packages/terminal/dist`,
  "browser",
  ["react", "react-dom", "@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/cli/src/index.ts`,
  `${ROOT}/packages/cli/dist`,
  "bun",
  ["@kvcs/core", "bun:sqlite", "node:sqlite"],
);
await bundleEntry(
  `${ROOT}/apps/desktop/src/main.tsx`,
  `${ROOT}/apps/desktop/dist`,
  "browser",
  [],
  "esm",
  "main.js",
);
await bundleEntry(
  `${ROOT}/apps/desktop/src/app.tsx`,
  `${ROOT}/apps/desktop/dist`,
  "browser",
  ["react", "react-dom", "zustand"],
  "esm",
  "app.js",
);
await bundleEntry(
  `${ROOT}/apps/desktop/src/theme-init.ts`,
  `${ROOT}/apps/desktop/dist`,
  "browser",
  [],
  "iife",
  "theme-init.js",
);
await bundleEntry(
  `${ROOT}/apps/desktop/electron/preload-entry.ts`,
  `${ROOT}/apps/desktop/dist`,
  "node",
  ["electron"],
  "cjs",
  "preload.cjs",
);
await bundleEntry(
  `${ROOT}/apps/desktop/electron/entry.ts`,
  `${ROOT}/apps/desktop/dist`,
  "node",
  ["electron", "@kvcs/core", "node-pty", "node:sqlite", "bun:sqlite"],
  "esm",
  "electron-main.mjs",
);

const cssProc = Bun.spawnSync(
  [
    `${ROOT}/node_modules/.bin/tailwindcss`,
    "-i",
    `${ROOT}/apps/desktop/src/styles/tokens.css`,
    "-o",
    `${ROOT}/apps/desktop/dist/styles.css`,
  ],
  { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
);

if (cssProc.exitCode !== 0) {
  console.error(new TextDecoder().decode(cssProc.stderr));
  throw new Error(`Tailwind build failed with exit code ${cssProc.exitCode}`);
}

const sourceHtml = readFileSync(`${ROOT}/apps/desktop/src/index.html`, "utf8");
const distHtml = sourceHtml.replaceAll('"./dist/', '"./');
writeFileSync(`${ROOT}/apps/desktop/dist/index.html`, distHtml, "utf8");
writeFileSync(
  `${ROOT}/apps/desktop/dist/package.json`,
  `${JSON.stringify({ type: "module", main: "./electron-main.mjs" }, null, 2)}\n`,
  "utf8",
);

const pdfWorkerCandidates = [
  `${ROOT}/packages/reader/node_modules/pdfjs-dist/build/pdf.worker.min.mjs`,
  `${ROOT}/node_modules/pdfjs-dist/build/pdf.worker.min.mjs`,
];
const pdfWorkerSource = pdfWorkerCandidates.find((candidate) =>
  existsSync(candidate),
);
if (pdfWorkerSource === undefined) {
  throw new Error("Unable to locate pdfjs-dist worker bundle.");
}
cpSync(pdfWorkerSource, `${ROOT}/apps/desktop/dist/pdf.worker.min.mjs`);

const kvcsCoreSource = existsSync(
  `${ROOT}/packages/storage/node_modules/@kvcs/core`,
)
  ? `${ROOT}/packages/storage/node_modules/@kvcs/core`
  : `${ROOT}/node_modules/@kvcs/core`;
if (existsSync(kvcsCoreSource)) {
  const kvcsTarget = `${ROOT}/apps/desktop/dist/node_modules/@kvcs/core`;
  mkdirSync(`${ROOT}/apps/desktop/dist/node_modules/@kvcs`, {
    recursive: true,
  });
  cpSync(kvcsCoreSource, kvcsTarget, {
    recursive: true,
    dereference: true,
    force: true,
  });
}

const nodePtyInstallation = validateNodePtyInstallation(ROOT);
verifyNodePtyRuntimeLoad(ROOT);
const stagedNodePtyDir = copyNodePtyRuntimeToDesktopDist(
  ROOT,
  nodePtyInstallation,
);
const electronBinary = resolveElectronBinary();
if (electronBinary !== null) {
  const smokeResult = runNodePtyElectronSmoke(
    electronBinary,
    `${ROOT}/apps/desktop/dist/electron-main.mjs`,
  );
  if (
    !resolve(smokeResult.resolvedPath).startsWith(
      `${resolve(stagedNodePtyDir)}${sep}`,
    )
  ) {
    throw new Error(
      `Electron resolved node-pty outside the staged desktop dist: ${smokeResult.resolvedPath}`,
    );
  }
  console.log(
    `Verified node-pty ${nodePtyInstallation.version} with Electron ${smokeResult.electronVersion} (N-API ${smokeResult.napiVersion}).`,
  );
} else {
  console.log(
    "Electron binary not found; staged node-pty native addon but skipped Electron runtime smoke check.",
  );
}

console.log("Kveria monorepo build complete.");
