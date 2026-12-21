import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ElectronProtocolLike } from "../../apps/desktop/electron/protocols/media-protocol.ts";
import {
  buildPluginCanvasNodeRendererAssetBaseUrl,
  buildPluginCanvasNodeRendererAssetUrl,
  buildPluginCanvasNodeRendererCsp,
  createPluginAssetProtocolHandler,
  KVERIA_PLUGIN_ASSET_SCHEME,
  KVERIA_PLUGIN_ASSET_SCHEME_PRIVILEGES,
  parsePluginCanvasNodeRendererAssetUrl,
  PluginAssetError,
  registerPluginAssetProtocol,
  verifyPluginCanvasNodeRendererAsset,
  type PluginCanvasNodeRendererAssetContext,
} from "../../apps/desktop/electron/protocols/plugin-asset-protocol.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kveria-plugin-asset-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(
  root: string,
  relativePath: string,
  data: string | Uint8Array,
): void {
  const target = join(root, ...relativePath.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}

interface TestPackage {
  readonly root: string;
  readonly installDir: string;
  readonly context: PluginCanvasNodeRendererAssetContext;
  readonly entryHtml: string;
  readonly scriptText: string;
  readonly checksumsPath: string;
}

function createTestPackage(
  options: {
    readonly html?: string;
    readonly script?: string;
    readonly extraFiles?: Readonly<Record<string, string>>;
  } = {},
): TestPackage {
  const root = makeTempDir();
  const installDir = join(root, "org.kveria.widget", "1.0.0");
  mkdirSync(installDir, { recursive: true });
  const entryHtml =
    options.html ??
    '<!doctype html><html><head><style>body{color:red}</style></head><body><script>window.__kveria=1</script><script src="./renderer.js"></script></body></html>';
  const scriptText =
    options.script ?? 'window.addEventListener("message", () => {});';
  const files: Record<string, string> = {
    "manifest.json": '{"id":"org.kveria.widget","version":"1.0.0"}\n',
    "dist/plugin.js": "// stub runtime\n",
    "ui/renderer.html": entryHtml,
    "ui/renderer.js": scriptText,
    ...(options.extraFiles ?? {}),
  };
  const checksumLines: string[] = [];
  for (const [relativePath, content] of Object.entries(files)) {
    writeFile(installDir, relativePath, content);
    checksumLines.push(`${sha256Hex(content)}  ${relativePath}`);
  }
  const checksumsContent = `${checksumLines.join("\n")}\n`;
  const checksumsPath = join(installDir, "CHECKSUMS.sha256");
  writeFileSync(checksumsPath, checksumsContent, "utf8");
  const context: PluginCanvasNodeRendererAssetContext = {
    pluginId: "org.kveria.widget",
    pluginVersion: "1.0.0",
    nodeType: "org.kveria.widget.board",
    typeVersion: 1,
    entry: "ui/renderer.html",
    sha256: sha256Hex(entryHtml),
    installDir,
    checksumsSha256: sha256Hex(checksumsContent),
  };
  return { root, installDir, context, entryHtml, scriptText, checksumsPath };
}

describe("plugin asset URL validation and CSP construction", () => {
  test("builds and parses canonical scoped renderer asset URLs", () => {
    const base = buildPluginCanvasNodeRendererAssetBaseUrl(
      "org.kveria.widget",
      "org.kveria.widget:board",
      2,
    );
    expect(base).toBe(
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget%3Aboard/2/",
    );
    const url = buildPluginCanvasNodeRendererAssetUrl(
      "org.kveria.widget",
      "org.kveria.widget:board",
      2,
      "ui/renderer.html",
    );
    expect(url).toBe(`${base}ui/renderer.html`);
    const parsed = parsePluginCanvasNodeRendererAssetUrl(url);
    expect(parsed).toEqual({
      ok: true,
      value: {
        pluginId: "org.kveria.widget",
        nodeType: "org.kveria.widget:board",
        typeVersion: 2,
        relativePath: "ui/renderer.html",
        relativeSegments: ["ui", "renderer.html"],
      },
    });
    expect(() =>
      buildPluginCanvasNodeRendererAssetUrl("Bad/Id", "node", 1, "a.js"),
    ).toThrow();
    expect(() =>
      buildPluginCanvasNodeRendererAssetUrl(
        "org.kveria.widget",
        "node",
        0,
        "a.js",
      ),
    ).toThrow();
    expect(() =>
      buildPluginCanvasNodeRendererAssetUrl(
        "org.kveria.widget",
        "node",
        1,
        "../escape.js",
      ),
    ).toThrow();
  });

  test("rejects foreign schemes, credentials, ports, queries, fragments, traversal, and unsafe segments", () => {
    const valid =
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui/renderer.html";
    expect(parsePluginCanvasNodeRendererAssetUrl(valid).ok).toBe(true);
    for (const bad of [
      "",
      ` ${valid}`,
      "https://org.kveria.widget/org.kveria.widget.board/1/ui/renderer.html",
      "kveria-plugin-asset://user:pass@org.kveria.widget/org.kveria.widget.board/1/ui/renderer.html",
      "kveria-plugin-asset://org.kveria.widget:8080/org.kveria.widget.board/1/ui/renderer.html",
      `${valid}?cache=1`,
      `${valid}#hash`,
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui/%2e%2e/escape.js",
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui/%2Fescape.js",
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui\\escape.js",
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/",
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui//renderer.html",
      "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/0/ui/renderer.html",
      "kveria-plugin-asset://org.kveria.widget/bad node/1/ui/renderer.html",
      `kveria-plugin-asset://org.kveria.widget/${"a".repeat(600)}/1/a.js`,
    ]) {
      expect(parsePluginCanvasNodeRendererAssetUrl(bad).ok).toBe(false);
    }
  });

  test("builds strict document CSP from verified inline script/style hashes without unsafe-inline or frame-ancestors", () => {
    const html =
      '<!doctype html><style>p{color:red}</style><script>window.__ok=1</script><script src="./renderer.js"></script>';
    const csp = buildPluginCanvasNodeRendererCsp(
      "org.kveria.widget",
      "org.kveria.widget.board",
      1,
      html,
    );
    const scriptHash = createHash("sha256")
      .update("window.__ok=1", "utf8")
      .digest("base64");
    const styleHash = createHash("sha256")
      .update("p{color:red}", "utf8")
      .digest("base64");
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("frame-ancestors");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(
      `script-src kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ 'sha256-${scriptHash}'`,
    );
    expect(csp).toContain(
      `style-src kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ 'sha256-${styleHash}'`,
    );
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
  });
});

describe("plugin asset package verification and protocol handler", () => {
  test("serves verified entry HTML and package-pinned subresources with strict headers", async () => {
    const pkg = createTestPackage();
    const handler = createPluginAssetProtocolHandler({
      resolveRenderer: (request) =>
        request.pluginId === pkg.context.pluginId &&
        request.nodeType === pkg.context.nodeType &&
        request.typeVersion === pkg.context.typeVersion
          ? pkg.context
          : null,
    });
    const entryUrl = buildPluginCanvasNodeRendererAssetUrl(
      pkg.context.pluginId,
      pkg.context.nodeType,
      pkg.context.typeVersion,
      pkg.context.entry,
    );
    const entryResponse = await handler.handleRequest(entryUrl);
    expect(entryResponse.status).toBe(200);
    expect(entryResponse.headers.get("Content-Type")).toContain("text/html");
    expect(entryResponse.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(entryResponse.headers.get("Cache-Control")).toBe(
      "private, no-store",
    );
    expect(entryResponse.headers.get("Referrer-Policy")).toBe("no-referrer");
    const csp = entryResponse.headers.get("Content-Security-Policy") ?? "";
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain(
      "script-src kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/",
    );
    expect(await entryResponse.text()).toBe(pkg.entryHtml);

    const headResponse = await handler.handleRequest(
      new Request(entryUrl, { method: "HEAD" }),
    );
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe("");

    const scriptUrl = buildPluginCanvasNodeRendererAssetUrl(
      pkg.context.pluginId,
      pkg.context.nodeType,
      pkg.context.typeVersion,
      "ui/renderer.js",
    );
    const scriptResponse = await handler.handleRequest(scriptUrl);
    expect(scriptResponse.status).toBe(200);
    expect(scriptResponse.headers.get("Content-Type")).toContain(
      "text/javascript",
    );
    expect(scriptResponse.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(scriptResponse.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await scriptResponse.text()).toBe(pkg.scriptText);

    const svgUrl = (() => {
      const data = createTestPackage({
        extraFiles: {
          "ui/icon.svg":
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="1" height="1"/></svg>',
        },
      });
      return {
        data,
        url: buildPluginCanvasNodeRendererAssetUrl(
          data.context.pluginId,
          data.context.nodeType,
          data.context.typeVersion,
          "ui/icon.svg",
        ),
      };
    })();
    const svgHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => svgUrl.data.context,
    });
    const svgResponse = await svgHandler.handleRequest(svgUrl.url);
    expect(svgResponse.status).toBe(200);
    expect(await svgResponse.text()).not.toContain("<script>");
  });

  test("fails closed for non-active renderers, unsupported methods, missing, oversized, symlinked, escaping, unpinned, and tampered assets", async () => {
    const pkg = createTestPackage();
    const makeHandler = (
      resolveRenderer: () => PluginCanvasNodeRendererAssetContext | null,
      maxAssetBytes?: number,
    ) =>
      createPluginAssetProtocolHandler({
        resolveRenderer,
        ...(maxAssetBytes !== undefined ? { maxAssetBytes } : {}),
      });
    const entryUrl = buildPluginCanvasNodeRendererAssetUrl(
      pkg.context.pluginId,
      pkg.context.nodeType,
      pkg.context.typeVersion,
      pkg.context.entry,
    );
    const assetUrl = (path: string) =>
      buildPluginCanvasNodeRendererAssetUrl(
        pkg.context.pluginId,
        pkg.context.nodeType,
        pkg.context.typeVersion,
        path,
      );

    const inactive = makeHandler(() => null);
    expect((await inactive.handleRequest(entryUrl)).status).toBe(404);
    const methodHandler = makeHandler(() => pkg.context);
    expect(
      (
        await methodHandler.handleRequest(
          new Request(entryUrl, { method: "POST" }),
        )
      ).status,
    ).toBe(405);
    expect((await methodHandler.handleRequest("not-a-url")).status).toBe(400);
    expect(
      (
        await methodHandler.handleRequest(
          "kveria-plugin-asset://org.kveria.widget/org.kveria.widget.board/1/ui/%2e%2e/escape.js",
        )
      ).status,
    ).toBe(400);

    expect(
      (await methodHandler.handleRequest(assetUrl("ui/missing.js"))).status,
    ).toBe(403);
    const missingFile = createTestPackage();
    unlinkSync(join(missingFile.installDir, "ui/renderer.js"));
    const missingFileHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => missingFile.context,
    });
    expect(
      (
        await missingFileHandler.handleRequest(
          buildPluginCanvasNodeRendererAssetUrl(
            missingFile.context.pluginId,
            missingFile.context.nodeType,
            missingFile.context.typeVersion,
            "ui/renderer.js",
          ),
        )
      ).status,
    ).toBe(404);
    expect(
      (await methodHandler.handleRequest(assetUrl("CHECKSUMS.sha256"))).status,
    ).toBe(403);
    expect(
      (await methodHandler.handleRequest(assetUrl("manifest.json"))).status,
    ).toBe(403);
    expect(
      (await methodHandler.handleRequest(assetUrl("ui/other.html"))).status,
    ).toBe(403);

    // Oversize asset (checked before reading/returning even when pinned).
    const oversize = createTestPackage({
      extraFiles: {
        "ui/large.json": JSON.stringify({ pad: "x".repeat(2048) }),
      },
    });
    const oversizeHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => oversize.context,
      maxAssetBytes: 512,
    });
    expect(
      (
        await oversizeHandler.handleRequest(
          buildPluginCanvasNodeRendererAssetUrl(
            oversize.context.pluginId,
            oversize.context.nodeType,
            oversize.context.typeVersion,
            "ui/large.json",
          ),
        )
      ).status,
    ).toBe(413);

    // Tampered asset bytes fail checksum verification.
    writeFileSync(join(pkg.installDir, "ui/renderer.js"), "tampered", "utf8");
    expect(
      (await methodHandler.handleRequest(assetUrl("ui/renderer.js"))).status,
    ).toBe(403);

    // Tampered CHECKSUMS.sha256 fails against the lock digest.
    const tamperedChecksums = createTestPackage();
    writeFileSync(
      tamperedChecksums.checksumsPath,
      `${sha256Hex("tampered")}  ui/renderer.js\n`,
      "utf8",
    );
    const tamperedChecksumsHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => tamperedChecksums.context,
    });
    expect(
      (
        await tamperedChecksumsHandler.handleRequest(
          buildPluginCanvasNodeRendererAssetUrl(
            tamperedChecksums.context.pluginId,
            tamperedChecksums.context.nodeType,
            tamperedChecksums.context.typeVersion,
            "ui/renderer.js",
          ),
        )
      ).status,
    ).toBe(403);

    // Entry descriptor SHA-256 mismatch fails closed.
    const descriptorMismatch = createTestPackage();
    const mismatchHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => ({
        ...descriptorMismatch.context,
        sha256: "f".repeat(64),
      }),
    });
    expect(
      (
        await mismatchHandler.handleRequest(
          buildPluginCanvasNodeRendererAssetUrl(
            descriptorMismatch.context.pluginId,
            descriptorMismatch.context.nodeType,
            descriptorMismatch.context.typeVersion,
            descriptorMismatch.context.entry,
          ),
        )
      ).status,
    ).toBe(403);

    // Symlinked file and directory are rejected.
    const symlinked = createTestPackage();
    const outside = join(symlinked.root, "outside.js");
    writeFileSync(outside, "outside", "utf8");
    unlinkSync(join(symlinked.installDir, "ui/renderer.js"));
    symlinkSync(outside, join(symlinked.installDir, "ui/renderer.js"));
    const symlinkHandler = createPluginAssetProtocolHandler({
      resolveRenderer: () => symlinked.context,
    });
    expect(
      (
        await symlinkHandler.handleRequest(
          buildPluginCanvasNodeRendererAssetUrl(
            symlinked.context.pluginId,
            symlinked.context.nodeType,
            symlinked.context.typeVersion,
            "ui/renderer.js",
          ),
        )
      ).status,
    ).toBe(403);
  });

  test("verifies package files directly and rejects invalid contexts without throwing raw errors", () => {
    const pkg = createTestPackage();
    const verified = verifyPluginCanvasNodeRendererAsset(
      pkg.context,
      pkg.context.entry,
    );
    expect(verified.isEntry).toBe(true);
    expect(verified.sha256).toBe(pkg.context.sha256);
    expect(verified.mimeType).toContain("text/html");

    const script = verifyPluginCanvasNodeRendererAsset(
      pkg.context,
      "ui/renderer.js",
    );
    expect(script.isEntry).toBe(false);
    expect(script.sha256).toBe(sha256Hex(pkg.scriptText));

    expect(() =>
      verifyPluginCanvasNodeRendererAsset(
        { ...pkg.context, entry: "../escape.html" },
        "../escape.html",
      ),
    ).toThrow(PluginAssetError);
    expect(() =>
      verifyPluginCanvasNodeRendererAsset(pkg.context, "ui//renderer.js"),
    ).toThrow(PluginAssetError);
    expect(() =>
      verifyPluginCanvasNodeRendererAsset(
        { ...pkg.context, installDir: join(pkg.root, "missing") },
        "ui/renderer.js",
      ),
    ).toThrow(PluginAssetError);
  });

  test("registers and unregisters the plugin asset scheme and exposes standard secure privileges", async () => {
    expect(KVERIA_PLUGIN_ASSET_SCHEME).toBe("kveria-plugin-asset");
    expect(KVERIA_PLUGIN_ASSET_SCHEME_PRIVILEGES).toEqual({
      standard: true,
      secure: true,
      supportFetchAPI: false,
      corsEnabled: false,
      stream: false,
    });
    const registered = new Map<
      string,
      (request: Request) => Response | Promise<Response>
    >();
    const unhandled: string[] = [];
    const protocol: ElectronProtocolLike = {
      handle(scheme, handler) {
        registered.set(scheme, handler);
      },
      unhandle(scheme) {
        unhandled.push(scheme);
      },
      registerSchemesAsPrivileged() {},
    };
    const pkg = createTestPackage();
    const unregister = registerPluginAssetProtocol(protocol, {
      resolveRenderer: () => pkg.context,
    });
    expect(registered.has(KVERIA_PLUGIN_ASSET_SCHEME)).toBe(true);
    const handler = registered.get(KVERIA_PLUGIN_ASSET_SCHEME);
    const response = await handler?.(
      new Request(
        buildPluginCanvasNodeRendererAssetUrl(
          pkg.context.pluginId,
          pkg.context.nodeType,
          pkg.context.typeVersion,
          pkg.context.entry,
        ),
      ),
    );
    expect(response?.status).toBe(200);
    unregister();
    unregister();
    expect(unhandled).toEqual([KVERIA_PLUGIN_ASSET_SCHEME]);
  });
});
