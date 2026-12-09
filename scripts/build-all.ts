import { mkdirSync } from "node:fs";

const ROOT = import.meta.dir + "/..";

async function bundleEntry(
  entrypoint: string,
  outdir: string,
  target: "bun" | "browser" = "bun",
  external: readonly string[] = [],
): Promise<void> {
  mkdirSync(outdir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [entrypoint],
    outdir,
    target,
    format: "esm",
    minify: false,
    external: [...external],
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
  `${ROOT}/apps/desktop/src/app.tsx`,
  `${ROOT}/apps/desktop/dist`,
  "browser",
  ["react", "react-dom", "zustand"],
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

console.log("Kveria monorepo build complete.");
