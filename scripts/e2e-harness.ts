import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function resolvePdfWorkerFile(): string {
  const candidates = [
    join(
      REPO_ROOT,
      "packages/reader/node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
    ),
    join(REPO_ROOT, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Unable to locate pdfjs-dist worker bundle.");
}

/** Options accepted by `startDesktopE2eServer`. */
export interface DesktopE2eServerOptions {
  /** TCP port to bind (`0` selects an ephemeral port). */
  readonly port?: number;
  /** Loopback host address (`"127.0.0.1"` by default). */
  readonly hostname?: string;
}

/** Running desktop E2E harness server handle and cleanup callback. */
export interface DesktopE2eServerHandle {
  /** Origin URL where the hardened desktop bundle is served. */
  readonly url: string;
  /** Bound TCP port number. */
  readonly port: number;
  /** Effective strict Content Security Policy HTTP header. */
  readonly csp: string;
  /** Isolated temporary directory holding the built bundle and HTML. */
  readonly tempDir: string;
  /** Stops the HTTP server and deletes `tempDir` cleanly. */
  readonly stop: () => Promise<void>;
}

/**
 * Computes CSP `'sha256-...'` source expressions for every inline `<script>`
 * block inside `html` (ignoring external `<script src="...">` tags).
 *
 * Time Complexity: O(N) over HTML length N.
 * Space Complexity: O(H) for extracted script hashes H.
 *
 * @param html Raw HTML document source.
 * @returns Ordered list of `'sha256-<base64>'` CSP tokens.
 */
export function computeInlineScriptCspHashes(html: string): readonly string[] {
  const hashes: string[] = [];
  const scriptPattern = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null = scriptPattern.exec(html);
  while (match !== null) {
    const body = match[1] ?? "";
    if (body.length > 0) {
      const digest = createHash("sha256").update(body, "utf8").digest("base64");
      hashes.push(`'sha256-${digest}'`);
    }
    match = scriptPattern.exec(html);
  }
  return hashes;
}

/**
 * Builds a strict Content Security Policy string with zero `'unsafe-inline'`,
 * `style-src 'self'`, and explicit SHA-256 hashes for allowed inline scripts.
 *
 * @param inlineScriptHashes SHA-256 source tokens for inline scripts.
 * @param includeFrameAncestors Whether to include `frame-ancestors 'none'` (HTTP header only).
 * @returns Formatted CSP policy string.
 */
export function buildStrictE2eCsp(
  inlineScriptHashes: readonly string[],
  includeFrameAncestors = true,
): string {
  const scriptSrc = ["'self'", ...inlineScriptHashes].join(" ");
  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self'",
    "img-src 'self' kveria-media: data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' kveria-media:",
    "worker-src 'self'",
    "frame-src 'self' kveria-plugin-asset:",
    "object-src 'none'",
    "base-uri 'none'",
    ...(includeFrameAncestors ? ["frame-ancestors 'none'"] : []),
    "form-action 'none'",
  ];
  return directives.join("; ");
}

function buildSandboxRendererCsp(origin: string): string {
  return [
    "default-src 'none'",
    `script-src ${origin}`,
    "style-src 'none'",
    "img-src data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    "form-action 'none'",
  ].join("; ");
}

function rewriteMetaCsp(html: string, metaCsp: string): string {
  const metaPattern =
    /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i;
  if (!metaPattern.test(html)) {
    return html;
  }
  return html.replace(
    metaPattern,
    `<meta http-equiv="Content-Security-Policy" content="${metaCsp}" />`,
  );
}

function ensureDesktopStylesheet(targetCssPath: string): void {
  const prebuiltCss = join(REPO_ROOT, "apps/desktop/dist/styles.css");
  if (existsSync(prebuiltCss)) {
    copyFileSync(prebuiltCss, targetCssPath);
    return;
  }

  const tailwindBin = join(REPO_ROOT, "node_modules/.bin/tailwindcss");
  const tokensCss = join(REPO_ROOT, "apps/desktop/src/styles/tokens.css");
  const proc = Bun.spawnSync(
    [tailwindBin, "-i", tokensCss, "-o", targetCssPath],
    {
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (proc.exitCode !== 0) {
    const stderrText = new TextDecoder().decode(proc.stderr);
    throw new Error(
      `Tailwind CSS build failed (exit ${proc.exitCode}): ${stderrText}`,
    );
  }
}

function parsePortOption(rawPort: number | undefined): number {
  if (rawPort !== undefined) {
    if (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535) {
      throw new Error(`Invalid E2E server port: ${rawPort}`);
    }
    return rawPort;
  }
  const envPort = process.env.KVERIA_E2E_PORT?.trim();
  if (envPort === undefined || envPort.length === 0) {
    return 0;
  }
  const parsed = Number(envPort);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid KVERIA_E2E_PORT value: "${envPort}"`);
  }
  return parsed;
}

/**
 * Bundles the desktop workbench (`apps/desktop/src/main.tsx`), ensures CSS and
 * `index.html` are staged in an isolated `os.tmpdir()` directory, computes the
 * SHA-256 hash of any inline `<script>` in `index.html`, and serves the app
 * over `127.0.0.1` with strict CSP headers (zero `'unsafe-inline'`).
 *
 * @param options Optional bind port and hostname overrides.
 * @returns Handle exposing the server URL, CSP string, temp directory, and `stop()`.
 * @throws {Error} If bundling, Tailwind CSS generation, or server startup fails.
 */
export async function startDesktopE2eServer(
  options: DesktopE2eServerOptions = {},
): Promise<DesktopE2eServerHandle> {
  const hostname = options.hostname ?? "127.0.0.1";
  const requestedPort = parsePortOption(options.port);
  const tempDir = mkdtempSync(join(tmpdir(), "kveria-e2e-"));
  const distDir = join(tempDir, "dist");

  try {
    mkdirSync(distDir, { recursive: true });
    copyFileSync(resolvePdfWorkerFile(), join(tempDir, "pdf.worker.min.mjs"));
    copyFileSync(
      join(REPO_ROOT, "tests/fixtures/sample-3-page.pdf"),
      join(tempDir, "sample.pdf"),
    );

    const buildResult = await Bun.build({
      entrypoints: [join(REPO_ROOT, "apps/desktop/src/main.tsx")],
      outdir: distDir,
      target: "browser",
      format: "esm",
      minify: false,
      naming: "main.[ext]",
    });
    if (!buildResult.success) {
      const messages = buildResult.logs.map((log) => log.message).join("\n");
      throw new Error(`Desktop E2E bundle build failed:\n${messages}`);
    }

    const themeInitBuild = await Bun.build({
      entrypoints: [join(REPO_ROOT, "apps/desktop/src/theme-init.ts")],
      outdir: distDir,
      target: "browser",
      format: "iife",
      minify: false,
      naming: "theme-init.[ext]",
    });
    if (!themeInitBuild.success) {
      const messages = themeInitBuild.logs.map((log) => log.message).join("\n");
      throw new Error(`Desktop E2E theme-init build failed:\n${messages}`);
    }

    const fixtureEntry = join(
      REPO_ROOT,
      "tests/e2e/fixtures/canvas-sdk-entry.tsx",
    );
    const fixtureBuild = await Bun.build({
      entrypoints: [fixtureEntry],
      outdir: tempDir,
      target: "browser",
      format: "esm",
      minify: false,
      naming: "canvas-sdk-fixture.[ext]",
    });
    if (!fixtureBuild.success) {
      const messages = fixtureBuild.logs.map((log) => log.message).join("\n");
      throw new Error(`Canvas SDK fixture build failed:\n${messages}`);
    }
    const motionFixtureBuild = await Bun.build({
      entrypoints: [
        join(REPO_ROOT, "tests/e2e/fixtures/canvas-motion-entry.tsx"),
      ],
      outdir: tempDir,
      target: "browser",
      format: "esm",
      minify: false,
      naming: "canvas-motion-fixture.[ext]",
    });
    if (!motionFixtureBuild.success) {
      const messages = motionFixtureBuild.logs
        .map((log) => log.message)
        .join("\n");
      throw new Error(`Canvas motion fixture build failed:\n${messages}`);
    }
    const actorsFixtureBuild = await Bun.build({
      entrypoints: [
        join(REPO_ROOT, "tests/e2e/fixtures/canvas-actors-entry.tsx"),
      ],
      outdir: tempDir,
      target: "browser",
      format: "esm",
      minify: false,
      naming: "canvas-actors-fixture.[ext]",
    });
    if (!actorsFixtureBuild.success) {
      const messages = actorsFixtureBuild.logs
        .map((log) => log.message)
        .join("\n");
      throw new Error(`Canvas actors fixture build failed:\n${messages}`);
    }
    for (const fixtureFile of [
      "canvas-sdk-fixture.html",
      "canvas-motion-fixture.html",
      "canvas-actors-fixture.html",
      "sandbox-renderer.html",
      "sandbox-renderer.js",
    ]) {
      copyFileSync(
        join(REPO_ROOT, "tests/e2e/fixtures", fixtureFile),
        join(tempDir, fixtureFile),
      );
    }

    ensureDesktopStylesheet(join(distDir, "styles.css"));

    const sourceHtmlPath = join(REPO_ROOT, "apps/desktop/src/index.html");
    const rawHtml = readFileSync(sourceHtmlPath, "utf8");
    const scriptHashes = computeInlineScriptCspHashes(rawHtml);
    const httpCsp = buildStrictE2eCsp(scriptHashes, true);
    const metaCsp = buildStrictE2eCsp(scriptHashes, false);
    const hardenedHtml = rewriteMetaCsp(rawHtml, metaCsp);
    writeFileSync(join(tempDir, "index.html"), hardenedHtml, "utf8");

    const resolvedTempRoot = resolve(tempDir);
    const server = Bun.serve({
      hostname,
      port: requestedPort,
      fetch(request) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: {
              "Content-Security-Policy": httpCsp,
              "X-Content-Type-Options": "nosniff",
            },
          });
        }

        const reqUrl = new URL(request.url);
        if (reqUrl.pathname === "/favicon.ico") {
          return new Response(null, {
            status: 204,
            headers: {
              "Content-Security-Policy": httpCsp,
              "X-Content-Type-Options": "nosniff",
              "Cache-Control": "no-store",
            },
          });
        }
        const relPath =
          reqUrl.pathname === "/"
            ? "index.html"
            : reqUrl.pathname.replace(/^\/+/, "");
        const candidatePath = resolve(resolvedTempRoot, relPath);
        if (
          candidatePath !== resolvedTempRoot &&
          !candidatePath.startsWith(`${resolvedTempRoot}${sep}`)
        ) {
          return new Response("Forbidden", {
            status: 403,
            headers: {
              "Content-Security-Policy": httpCsp,
              "X-Content-Type-Options": "nosniff",
            },
          });
        }

        if (!existsSync(candidatePath)) {
          return new Response("Not Found", {
            status: 404,
            headers: {
              "Content-Security-Policy": httpCsp,
              "X-Content-Type-Options": "nosniff",
            },
          });
        }

        const ext = extname(candidatePath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
        const body = readFileSync(candidatePath);
        const responseCsp =
          relPath === "sandbox-renderer.html"
            ? buildSandboxRendererCsp(new URL(request.url).origin)
            : httpCsp;

        return new Response(request.method === "HEAD" ? null : body, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Content-Security-Policy": responseCsp,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          },
        });
      },
    });

    const boundPort = server.port ?? requestedPort;
    const url = `http://${hostname}:${boundPort}`;
    let stopped = false;

    const stop = async (): Promise<void> => {
      if (stopped) {
        return;
      }
      stopped = true;
      try {
        await server.stop(true);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    };

    return {
      url,
      port: boundPort,
      csp: httpCsp,
      tempDir,
      stop,
    };
  } catch (error: unknown) {
    rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.main) {
  const handle = await startDesktopE2eServer();
  console.log(`Kveria desktop E2E harness ready at ${handle.url}`);

  let shuttingDown = false;
  const cleanupSync = (): void => {
    rmSync(handle.tempDir, { recursive: true, force: true });
  };
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    try {
      await handle.stop();
    } finally {
      cleanupSync();
    }
    process.exit(0);
  };

  process.once("exit", cleanupSync);
  process.once("SIGINT", () => {
    void shutdown();
  });
  process.once("SIGTERM", () => {
    void shutdown();
  });
}
