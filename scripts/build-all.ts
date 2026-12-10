import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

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
  ["@kvcs/core", "bun:sqlite", "node:sqlite"],
);
await bundleEntry(
  `${ROOT}/packages/panel-wm/src/index.ts`,
  `${ROOT}/packages/panel-wm/dist`,
  "bun",
  [],
);
await bundleEntry(
  `${ROOT}/packages/plugin-sdk/src/index.ts`,
  `${ROOT}/packages/plugin-sdk/dist`,
  "bun",
  ["@kveria/core"],
);
await bundleEntry(
  `${ROOT}/packages/cli/src/index.ts`,
  `${ROOT}/packages/cli/dist`,
  "bun",
  ["bun:sqlite", "node:sqlite"],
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
  ["electron", "@kvcs/core", "node:sqlite", "bun:sqlite"],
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

const kvcsCoreSource = `${ROOT}/packages/core/node_modules/@kvcs/core`;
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

console.log("Kveria monorepo build complete.");
