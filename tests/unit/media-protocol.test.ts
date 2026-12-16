import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type VaultManifest } from "@kveria/core";
import {
  packKvpkgFromDirectory,
  type KvpkgManifestData,
} from "@kveria/plugin-host";
import {
  ALL_CAPABILITY_NAMES,
  validatePluginManifest,
} from "@kveria/plugin-sdk";
import {
  attachKvpkgAssociationHandlers,
  CAPABILITY_LABELS,
  createMediaProtocolHandler,
  createMediaResolveRegionIpcHandler,
  describeCapabilitiesPlainLanguage,
  extractKvpkgPathsFromArgv,
  IpcProtocolError,
  KVERIA_MEDIA_SCHEME,
  parseHttpByteRange,
  previewKvpkgAssociation,
  registerMediaProtocol,
  resolveMediaRegion,
  sanitizeSvgContent,
  type ElectronAssociationAppLike,
  type ElectronOpenFileEventLike,
  type ElectronProtocolLike,
} from "../../apps/desktop/electron/index.ts";

const TEXT_ENCODER = new TextEncoder();
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-media-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function makeVaultManifest(
  id: string,
  sources: ReadonlyArray<{ readonly id: string; readonly rootUri: string }>,
): VaultManifest {
  return {
    schemaVersion: 1,
    id,
    name: `Vault ${id}`,
    createdAt: "2026-12-09T00:00:00.000Z",
    relocationHint: "prompt",
    sources: sources.map((src) => ({
      id: src.id,
      label: src.id,
      rootUri: src.rootUri,
      includeGlobs: ["**/*"],
      excludeGlobs: [],
    })),
  };
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Scoped kveria-media:// Protocol Handler", () => {
  test("registers via Electron protocol.handle adapter and serves allowlisted media with nosniff", async () => {
    const baseDir = makeTempDir();
    const docsDir = join(baseDir, "comics");
    mkdirSync(join(docsDir, "chapter-1"), { recursive: true });

    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
    ]);
    writeFileSync(join(docsDir, "chapter-1", "page-01.png"), pngBytes);

    const vault = makeVaultManifest("manga-vault", [
      { id: "comics", rootUri: docsDir },
    ]);

    const registeredHandlers = new Map<
      string,
      (req: Request) => Response | Promise<Response>
    >();
    let unhandleCount = 0;
    const protocolMock: ElectronProtocolLike = {
      handle(scheme, listener) {
        registeredHandlers.set(scheme, listener);
      },
      unhandle(scheme) {
        registeredHandlers.delete(scheme);
        unhandleCount += 1;
      },
    };

    const unregister = registerMediaProtocol(protocolMock, {
      getActiveVault: () => vault,
    });

    const registered = registeredHandlers.get(KVERIA_MEDIA_SCHEME);
    expect(registered).toBeDefined();

    const response = await registered!(
      new Request("kveria-media://manga-vault/comics/chapter-1/page-01.png"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe(
      String(pngBytes.length),
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pngBytes);

    const headResp = await registered!(
      new Request("kveria-media://manga-vault/comics/chapter-1/page-01.png", {
        method: "HEAD",
      }),
    );
    expect(headResp.status).toBe(200);
    expect(headResp.headers.get("content-length")).toBe(
      String(pngBytes.length),
    );
    expect(new Uint8Array(await headResp.arrayBuffer()).length).toBe(0);

    const postResp = await registered!(
      new Request("kveria-media://manga-vault/comics/chapter-1/page-01.png", {
        method: "POST",
      }),
    );
    expect(postResp.status).toBe(405);

    unregister();
    unregister();
    expect(unhandleCount).toBe(1);
    expect(registeredHandlers.size).toBe(0);
  });

  test("handles HTTP Range requests (start-end, open-ended, suffix, clamped) and 416 errors", async () => {
    const baseDir = makeTempDir();
    const docsDir = join(baseDir, "pdfs");
    mkdirSync(docsDir, { recursive: true });

    const payload = TEXT_ENCODER.encode("0123456789ABCDEF");
    writeFileSync(join(docsDir, "sample.pdf"), payload);

    const vault = makeVaultManifest("study-vault", [
      { id: "pdfs", rootUri: docsDir },
    ]);
    const handler = createMediaProtocolHandler({
      getActiveVault: () => vault,
    });

    const url = "kveria-media://study-vault/pdfs/sample.pdf";

    // Explicit start-end range
    const r1 = await handler.handleRequest(
      new Request(url, { headers: { Range: "bytes=2-5" } }),
    );
    expect(r1.status).toBe(206);
    expect(r1.headers.get("content-type")).toBe("application/pdf");
    expect(r1.headers.get("access-control-allow-origin")).toBe("*");
    expect(r1.headers.get("content-range")).toBe("bytes 2-5/16");
    expect(r1.headers.get("content-length")).toBe("4");
    expect(r1.headers.get("accept-ranges")).toBe("bytes");
    expect(await r1.text()).toBe("2345");

    // Open-ended range
    const r2 = await handler.handleRequest(
      new Request(url, { headers: { Range: "bytes=12-" } }),
    );
    expect(r2.status).toBe(206);
    expect(r2.headers.get("content-range")).toBe("bytes 12-15/16");
    expect(await r2.text()).toBe("CDEF");

    // Suffix range
    const r3 = await handler.handleRequest(
      new Request(url, { headers: { Range: "bytes=-3" } }),
    );
    expect(r3.status).toBe(206);
    expect(r3.headers.get("content-range")).toBe("bytes 13-15/16");
    expect(await r3.text()).toBe("DEF");

    // Clamped end beyond file size
    const r4 = await handler.handleRequest(
      new Request(url, { headers: { Range: "bytes=14-999" } }),
    );
    expect(r4.status).toBe(206);
    expect(r4.headers.get("content-range")).toBe("bytes 14-15/16");
    expect(await r4.text()).toBe("EF");

    // Out-of-bounds and malformed ranges -> 416
    for (const badRange of [
      "bytes=16-20",
      "bytes=100-",
      "bytes=10-5",
      "bytes=-0",
      "bytes=abc-def",
      "items=0-5",
      "bytes=0-1,2-3",
    ]) {
      const badResp = await handler.handleRequest(
        new Request(url, { headers: { Range: badRange } }),
      );
      expect(badResp.status).toBe(416);
      expect(badResp.headers.get("content-range")).toBe("bytes */16");
      expect(badResp.headers.get("x-content-type-options")).toBe("nosniff");
    }

    expect(parseHttpByteRange(null, 16)).toEqual({ kind: "none" });
  });

  test("serves Range requests by reading only requested bytes and enforces max file size before reading", async () => {
    const baseDir = makeTempDir();
    const pdfsDir = join(baseDir, "bounded-pdfs");
    mkdirSync(pdfsDir, { recursive: true });
    const filePath = join(pdfsDir, "bounded.pdf");
    writeFileSync(filePath, TEXT_ENCODER.encode("0123456789ABCDEF"));

    const vault = makeVaultManifest("bounded-vault", [
      { id: "pdfs", rootUri: pdfsDir },
    ]);
    const handler = createMediaProtocolHandler({
      getActiveVault: () => vault,
    });
    const url = "kveria-media://bounded-vault/pdfs/bounded.pdf";

    const originalReadSync = nodeFs.readSync;
    let readBytesTotal = 0;
    const readFileSpy = spyOn(nodeFs, "readFileSync").mockImplementation(() => {
      throw new Error("Whole-file read is forbidden for Range requests.");
    });
    const readSyncSpy = spyOn(nodeFs, "readSync").mockImplementation(((
      fd: number,
      buffer: NodeJS.ArrayBufferView,
      offset: number,
      length: number,
      position: number | null,
    ): number => {
      readBytesTotal += length;
      return originalReadSync(fd, buffer, offset, length, position);
    }) as typeof nodeFs.readSync);
    try {
      const ranged = await handler.handleRequest(
        new Request(url, { headers: { Range: "bytes=2-5" } }),
      );
      expect(ranged.status).toBe(206);
      expect(await ranged.text()).toBe("2345");
      expect(readBytesTotal).toBe(4);
      expect(readFileSpy).not.toHaveBeenCalled();

      readBytesTotal = 0;
      const rangedHead = await handler.handleRequest(
        new Request(url, {
          method: "HEAD",
          headers: { Range: "bytes=0-3" },
        }),
      );
      expect(rangedHead.status).toBe(206);
      expect(rangedHead.headers.get("content-length")).toBe("4");
      expect(readBytesTotal).toBe(0);

      const full = await handler.handleRequest(new Request(url));
      expect(full.status).toBe(200);
      expect(await full.text()).toBe("0123456789ABCDEF");
      expect(readFileSpy).not.toHaveBeenCalled();
    } finally {
      readFileSpy.mockRestore();
      readSyncSpy.mockRestore();
    }

    const limitedHandler = createMediaProtocolHandler({
      getActiveVault: () => vault,
      maxFileBytes: 8,
    });
    const oversizeReadFileSpy = spyOn(nodeFs, "readFileSync");
    const oversizeReadSyncSpy = spyOn(nodeFs, "readSync");
    try {
      const oversized = await limitedHandler.handleRequest(new Request(url));
      expect(oversized.status).toBe(413);
      expect(await oversized.text()).toContain("8-byte limit");
      expect(oversizeReadFileSpy).not.toHaveBeenCalled();
      expect(oversizeReadSyncSpy).not.toHaveBeenCalled();
    } finally {
      oversizeReadFileSpy.mockRestore();
      oversizeReadSyncSpy.mockRestore();
    }

    // Oversized SVG is rejected before sanitization reads it.
    const svgPath = join(pdfsDir, "bounded.svg");
    writeFileSync(
      svgPath,
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" /></svg>',
      "utf8",
    );
    const svgLimited = createMediaProtocolHandler({
      getActiveVault: () => vault,
      maxSvgBytes: 16,
    });
    const svgReadFileSpy = spyOn(nodeFs, "readFileSync");
    try {
      const oversizedSvg = await svgLimited.handleRequest(
        new Request("kveria-media://bounded-vault/pdfs/bounded.svg"),
      );
      expect(oversizedSvg.status).toBe(413);
      expect(svgReadFileSpy).not.toHaveBeenCalled();
    } finally {
      svgReadFileSpy.mockRestore();
    }
  });

  test("rejects traversal, cross-vault access, unregistered sources, non-media files, file:// URLs, and symlink escapes with 403", async () => {
    const baseDir = makeTempDir();
    const rootA = join(baseDir, "source-a");
    const rootB = join(baseDir, "source-b");
    const outsideDir = join(baseDir, "outside-secret");

    mkdirSync(join(rootA, "nested"), { recursive: true });
    mkdirSync(rootB, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const outsidePng = new Uint8Array([0x47, 0x49, 0x46, 0x38]);
    writeFileSync(join(rootA, "nested", "ok.png"), validPng);
    writeFileSync(join(rootA, "script.js"), "console.log('secret');\n");
    writeFileSync(join(rootB, "other.png"), validPng);
    writeFileSync(join(outsideDir, "secret.png"), outsidePng);
    symlinkSync(
      join(outsideDir, "secret.png"),
      join(rootA, "nested", "escape-link.png"),
    );

    const vaultA = makeVaultManifest("vault-a", [
      { id: "src-a", rootUri: rootA },
    ]);
    const vaultB = makeVaultManifest("vault-b", [
      { id: "src-b", rootUri: rootB },
    ]);

    const handler = createMediaProtocolHandler({
      getActiveVault: () => vaultA,
      manifests: [vaultA, vaultB],
    });

    // Traversal attempts
    for (const evilUrl of [
      "kveria-media://vault-a/src-a/../outside-secret/secret.png",
      "kveria-media://vault-a/src-a/nested/../../outside-secret/secret.png",
      "kveria-media://vault-a/src-a/%2e%2e/outside-secret/secret.png",
      "kveria-media://vault-a/src-a/nested%2f..%2fsecret.png",
      "kveria-media://vault-a/src-a/nested\\ok.png",
    ]) {
      const resp = await handler.handleRequest(evilUrl);
      expect(resp.status).toBe(403);
    }

    // Cross-vault access
    const crossVaultResp = await handler.handleRequest(
      "kveria-media://vault-b/src-b/other.png",
    );
    expect(crossVaultResp.status).toBe(403);

    // Unregistered sourceId
    const unknownSourceResp = await handler.handleRequest(
      "kveria-media://vault-a/unknown-src/ok.png",
    );
    expect(unknownSourceResp.status).toBe(403);

    // Arbitrary file:// URL rejection
    const fileUrlResp = await handler.handleRequest(
      `file://${join(rootA, "nested", "ok.png")}`,
    );
    expect(fileUrlResp.status).toBe(403);

    // Non-allowlisted file extension (.js)
    const jsResp = await handler.handleRequest(
      "kveria-media://vault-a/src-a/script.js",
    );
    expect(jsResp.status).toBe(403);

    // Real filesystem symlink pointing outside SourceRef root -> 403
    const symlinkResp = await handler.handleRequest(
      "kveria-media://vault-a/src-a/nested/escape-link.png",
    );
    expect(symlinkResp.status).toBe(403);

    // Missing regular file inside registered root -> 404
    const missingResp = await handler.handleRequest(
      "kveria-media://vault-a/src-a/nested/missing.png",
    );
    expect(missingResp.status).toBe(404);
  });

  test("sanitizes SVG XSS vectors (<script>, <foreignObject>, on*, javascript:/vbscript:/data:text/html URIs)", async () => {
    const baseDir = makeTempDir();
    const svgDir = join(baseDir, "diagrams");
    mkdirSync(svgDir, { recursive: true });

    const maliciousSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">',
      "  <script>fetch('https://evil.example')</script >",
      '  <scr<script>ipt>alert("nested")</script>',
      '  <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><script>evil()</script></body></foreignObject>',
      '  <a href="javascript:alert(2)" xlink:href="&#106;avascript:alert(3)" onclick="steal()">',
      '    <rect x="10" y="10" width="40" height="40" fill="blue" onmouseover="boom()" />',
      "  </a>",
      '  <image src="vbscript:msgbox(1)" href="data:text/html,<script>alert(4)</script>" />',
      '  <circle cx="20" cy="20" r="5" style="background:url(javascript:alert(5))" />',
      '  <animate attributeName="href" to="javascript:alert(6)" />',
      '  <use href="#safe-symbol" />',
      "</svg>",
    ].join("\n");

    writeFileSync(join(svgDir, "diagram.svg"), maliciousSvg, "utf8");

    const vault = makeVaultManifest("diagram-vault", [
      { id: "diagrams", rootUri: svgDir },
    ]);
    const handler = createMediaProtocolHandler({
      getActiveVault: () => vault,
    });

    const resp = await handler.handleRequest(
      "kveria-media://diagram-vault/diagrams/diagram.svg",
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-type")).toBe("image/svg+xml");
    expect(resp.headers.get("x-content-type-options")).toBe("nosniff");

    const sanitized = await resp.text();
    const lower = sanitized.toLowerCase();
    expect(lower).not.toContain("<script");
    expect(lower).not.toContain("<foreignobject");
    expect(lower).not.toContain("onload");
    expect(lower).not.toContain("onclick");
    expect(lower).not.toContain("onmouseover");
    expect(lower).not.toContain("javascript:");
    expect(lower).not.toContain("vbscript:");
    expect(lower).not.toContain("data:text/html");
    expect(sanitized).toContain("<rect");
    expect(sanitized).toContain('fill="blue"');
    expect(sanitized).toContain('href="#safe-symbol"');

    // Direct helper check for obfuscated entity/whitespace URIs
    const obfuscated = sanitizeSvgContent(
      '<svg><a href="  java&#x09;script:alert(1)">ok</a></svg>',
    );
    expect(obfuscated.toLowerCase()).not.toContain("javascript:");

    // Range request over SVG slices the sanitized bytes
    const rangeResp = await handler.handleRequest(
      new Request("kveria-media://diagram-vault/diagrams/diagram.svg", {
        headers: { Range: "bytes=0-15" },
      }),
    );
    expect(rangeResp.status).toBe(206);
    expect(await rangeResp.text()).toBe(sanitized.slice(0, 16));
  });

  test("blocks zero-padded numeric entities, XML namespace prefixes, data:image/svg+xml, PIs/DOCTYPE, and unsafe <style> bodies", () => {
    const bypassSvg = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml-stylesheet type="text/xsl" href="javascript:alert(1)"?>',
      '<!DOCTYPE svg [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink">',
      "  <s:script>alert('ns-script')</s:script>",
      '  <s:foreignObject width="50" height="50"><div>x</div></s:foreignObject>',
      '  <a x:href="&#0000000000106;avascript:alert(1)" href="&#x00000000006a;avascript:alert(2)" x:onclick="evil()">',
      '    <image x:src="data:image/svg+xml,<svg onload=alert(1)></svg>" href="data:text/xml,<x/>" />',
      '    <s:animate x:attributeName="x:href" to="javascript:alert(3)" />',
      "  </a>",
      "  <style>rect { background: url(javascript:alert(4)); }</style>",
      '  <s:style>@import url("https://evil.example/a.css");</s:style>',
      "  <style>rect { fill: #2563eb; }</style>",
      '  <rect x="0" y="0" width="10" height="10" />',
      "</svg>",
    ].join("\n");

    const cleaned = sanitizeSvgContent(bypassSvg);
    const lower = cleaned.toLowerCase();

    expect(cleaned).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(lower).not.toContain("xml-stylesheet");
    expect(lower).not.toContain("<!doctype");
    expect(lower).not.toContain("<!entity");
    expect(lower).not.toContain("script");
    expect(lower).not.toContain("foreignobject");
    expect(lower).not.toContain("onclick");
    expect(lower).not.toContain("javascript:");
    expect(lower).not.toContain("data:image/svg+xml");
    expect(lower).not.toContain("data:text/xml");
    expect(lower).not.toContain("@import");
    expect(lower).not.toContain("s:animate");
    expect(cleaned).toContain("<style>rect { fill: #2563eb; }</style>");
    expect(cleaned).toContain("<rect");
  });

  test("blocks arbitrary data: URIs (data:text/javascript, data:, data:image/svg) while preserving safe raster data:image/png;base64", () => {
    const svg = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '  <a href="data:text/javascript,alert(1)">js-data</a>',
      '  <a href="da&#x74;a:application/javascript,alert(2)">encoded-data</a>',
      '  <a href="data:,evil">bare-data</a>',
      '  <image href="data:image/svg;base64,PHN2Zz4=" />',
      '  <image href="vbscript:msgbox(1)" />',
      '  <image href="data:image/png;base64,iVBORw0KGgo=" />',
      '  <rect style="background:url(data:text/javascript,alert(3))" />',
      "  <rect style=\"content: 'metadata:ok'\" />",
      "</svg>",
    ].join("\n");

    const cleaned = sanitizeSvgContent(svg);
    const lower = cleaned.toLowerCase();

    expect(lower).not.toContain("data:text/javascript");
    expect(lower).not.toContain("data:application/javascript");
    expect(lower).not.toContain("data:,evil");
    expect(lower).not.toContain("data:image/svg");
    expect(lower).not.toContain("vbscript:");
    expect(cleaned).toContain('href="data:image/png;base64,iVBORw0KGgo="');
    expect(cleaned).toContain("metadata:ok");
  });
});

describe("VisualRegionAnchor Resolution (kveria:media:resolveRegion)", () => {
  test("resolves valid normalized bbox and pixelBounds anchors into canonical scoped URLs", async () => {
    const baseDir = makeTempDir();
    const pagesDir = join(baseDir, "manga");
    mkdirSync(join(pagesDir, "vol1"), { recursive: true });
    writeFileSync(
      join(pagesDir, "vol1", "p003.webp"),
      new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    );

    const vault = makeVaultManifest("visual-vault", [
      { id: "manga", rootUri: pagesDir },
    ]);

    const resolved = resolveMediaRegion(
      {
        vaultId: "visual-vault",
        sourceId: "manga",
        relativePath: "vol1/p003.webp",
        page: 3,
        bbox: [0.1, 0.2, 0.5, 0.25],
        anchor: {
          assetSha256: "a".repeat(64),
          pageIndex: 2,
          spreadSide: "right",
          panelId: "panel-2",
          readingOrderIndex: 1,
          regionKind: "speech-bubble",
          extractorId: "local-ocr",
          extractorVersion: "1.0.0",
        },
      },
      { getActiveVault: () => vault },
    );

    expect(resolved.url).toBe(
      "kveria-media://visual-vault/manga/vol1/p003.webp",
    );
    expect(resolved.regionUrl).toBe(
      "kveria-media://visual-vault/manga/vol1/p003.webp#page=3&bbox=0.1,0.2,0.5,0.25",
    );
    expect(resolved.mimeType).toBe("image/webp");
    expect(resolved.anchor.page).toBe(3);
    expect(resolved.anchor.pageIndex).toBe(2);
    expect(resolved.anchor.bbox).toEqual([0.1, 0.2, 0.5, 0.25]);
    expect(resolved.anchor.regionKind).toBe("speech-bubble");

    // Pixel bounds with image dimensions derive normalized bbox
    const ipcHandler = createMediaResolveRegionIpcHandler({
      getActiveVault: () => vault,
    });
    const pixelResult = (await ipcHandler(
      { senderFrame: { url: "app://kveria/index.html" } },
      {
        vaultId: "visual-vault",
        sourceId: "manga",
        relativePath: "vol1/p003.webp",
        page: 1,
        pixelBounds: {
          x: 100,
          y: 200,
          width: 400,
          height: 300,
          imageWidth: 1000,
          imageHeight: 1000,
        },
      },
    )) as ReturnType<typeof resolveMediaRegion>;

    expect(pixelResult.anchor.bbox).toEqual([0.1, 0.2, 0.4, 0.3]);
    expect(pixelResult.anchor.pixelBounds?.width).toBe(400);
  });

  test("rejects out-of-range bbox, invalid page, traversal, and scope violations", () => {
    const baseDir = makeTempDir();
    const pagesDir = join(baseDir, "scans");
    mkdirSync(pagesDir, { recursive: true });
    writeFileSync(
      join(pagesDir, "sheet.png"),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );

    const vault = makeVaultManifest("scan-vault", [
      { id: "scans", rootUri: pagesDir },
    ]);

    const invalidPayloads: unknown[] = [
      // x + width > 1
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1,
        bbox: [0.6, 0.1, 0.5, 0.2],
      },
      // y + height > 1
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1,
        bbox: [0.1, 0.8, 0.2, 0.3],
      },
      // zero width
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1,
        bbox: [0.1, 0.1, 0, 0.2],
      },
      // negative x
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1,
        bbox: [-0.1, 0.1, 0.2, 0.2],
      },
      // non-positive or fractional page
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 0,
        bbox: [0.1, 0.1, 0.2, 0.2],
      },
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1.5,
        bbox: [0.1, 0.1, 0.2, 0.2],
      },
      // path traversal
      {
        vaultId: "scan-vault",
        sourceId: "scans",
        relativePath: "../sheet.png",
        page: 1,
        bbox: [0.1, 0.1, 0.2, 0.2],
      },
      // cross-vault
      {
        vaultId: "other-vault",
        sourceId: "scans",
        relativePath: "sheet.png",
        page: 1,
        bbox: [0.1, 0.1, 0.2, 0.2],
      },
    ];

    for (const payload of invalidPayloads) {
      expect(() =>
        resolveMediaRegion(payload, { getActiveVault: () => vault }),
      ).toThrow(IpcProtocolError);
    }
  });
});

describe(".kvpkg OS File Association & Plain-Language Capability Preview", () => {
  test("extracts .kvpkg paths from argv while handling flags, --, quotes, and ignoring traversal", () => {
    const workDir = makeTempDir("kveria-argv-");
    const extracted = extractKvpkgPathsFromArgv(
      [
        "/usr/bin/kveria",
        "--ozone-platform=wayland",
        "notes.md",
        '"./plugins/reader.kvpkg"',
        "../escape.kvpkg",
        "--",
        "-dash-prefixed.kvpkg",
        "./plugins/reader.kvpkg",
      ],
      { cwd: workDir },
    );

    expect(extracted).toEqual([
      join(workDir, "plugins", "reader.kvpkg"),
      join(workDir, "-dash-prefixed.kvpkg"),
    ]);

    const withValueFlags = extractKvpkgPathsFromArgv(
      [
        "/usr/bin/kveria",
        "--vault",
        "ignored-value.kvpkg",
        "--reuse",
        "actual.kvpkg",
      ],
      { cwd: workDir, valueFlags: new Set(["--vault"]) },
    );
    expect(withValueFlags).toEqual([join(workDir, "actual.kvpkg")]);
  });

  test("wires startup argv, macOS open-file, and Windows/Linux second-instance hooks safely", () => {
    const baseDir = makeTempDir("kveria-assoc-");
    const validOne = join(baseDir, "one.kvpkg");
    const validTwo = join(baseDir, "two.kvpkg");
    const validThree = join(baseDir, "three.kvpkg");
    const symlinkPkg = join(baseDir, "link.kvpkg");

    writeFileSync(validOne, new Uint8Array([0x1f, 0x8b, 0x08]));
    writeFileSync(validTwo, new Uint8Array([0x1f, 0x8b, 0x08]));
    writeFileSync(validThree, new Uint8Array([0x1f, 0x8b, 0x08]));
    symlinkSync(validOne, symlinkPkg);

    const listeners = new Map<string, (...args: unknown[]) => void>();
    const appMock: ElectronAssociationAppLike = {
      on(event: string, listener: (...args: never[]) => void) {
        listeners.set(event, listener as (...args: unknown[]) => void);
      },
      off(event: string) {
        listeners.delete(event);
      },
    };

    const opened: Array<{ path: string; source: string }> = [];
    const rejected: Array<{ rawPath: string; source: string }> = [];

    const handle = attachKvpkgAssociationHandlers(
      appMock,
      {
        onKvpkgOpen(filePath, source) {
          opened.push({ path: filePath, source });
        },
        onInvalidKvpkg(rawPath, _err, source) {
          rejected.push({ rawPath, source });
        },
      },
      {
        cwd: baseDir,
        argv: ["kveria", "--flag", "one.kvpkg", "missing.kvpkg"],
      },
    );

    expect(handle.initialPaths).toEqual([validOne]);
    expect(opened).toEqual([{ path: validOne, source: "startup-argv" }]);
    expect(rejected).toEqual([
      { rawPath: join(baseDir, "missing.kvpkg"), source: "startup-argv" },
    ]);

    // macOS open-file
    let prevented = false;
    const openFileEvent: ElectronOpenFileEventLike = {
      preventDefault() {
        prevented = true;
      },
    };
    listeners.get("open-file")?.(openFileEvent, validTwo);
    expect(prevented).toBe(true);
    expect(opened.at(-1)).toEqual({ path: validTwo, source: "open-file" });

    // Reject symlinked .kvpkg in open-file
    listeners.get("open-file")?.(openFileEvent, symlinkPkg);
    expect(rejected.at(-1)).toEqual({
      rawPath: symlinkPkg,
      source: "open-file",
    });

    // Windows/Linux second-instance
    listeners.get("second-instance")?.(
      {},
      ["kveria.exe", "--reuse", "three.kvpkg", "ignored.txt"],
      baseDir,
    );
    expect(opened.at(-1)).toEqual({
      path: validThree,
      source: "second-instance",
    });

    handle.detach();
    expect(listeners.size).toBe(0);
  });

  test("translates all capabilities into plain language for en and zh-CN and previews a real packed .kvpkg", async () => {
    const enDescriptions = describeCapabilitiesPlainLanguage(
      ALL_CAPABILITY_NAMES,
      "en",
    );
    const zhDescriptions = describeCapabilitiesPlainLanguage(
      ALL_CAPABILITY_NAMES,
      "zh-CN",
    );

    expect(enDescriptions.length).toBe(ALL_CAPABILITY_NAMES.length);
    expect(zhDescriptions.length).toBe(ALL_CAPABILITY_NAMES.length);
    for (const cap of ALL_CAPABILITY_NAMES) {
      expect(CAPABILITY_LABELS.en[cap].label.length).toBeGreaterThan(0);
      expect(CAPABILITY_LABELS["zh-CN"][cap].label.length).toBeGreaterThan(0);
    }

    // Build a real .kvpkg from a temporary directory using packKvpkgFromDirectory
    const tempDir = makeTempDir("kveria-pack-assoc-");
    const srcDir = join(tempDir, "plugin-src");
    mkdirSync(join(srcDir, "dist"), { recursive: true });

    const manifest: KvpkgManifestData = {
      id: "org.kveria.comic-ocr",
      name: "Comic OCR Helper",
      version: "1.4.0",
      kind: "ingestor",
      runtime: "js-utility",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "Apache-2.0",
      capabilities: ["vault:read", "llm:embed", "ui:panel"],
    };

    writeFileSync(
      join(srcDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    writeFileSync(
      join(srcDir, "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><circle cx="8" cy="8" r="6" /></svg>',
      "utf8",
    );
    writeFileSync(
      join(srcDir, "dist", "index.js"),
      "export const ingest = () => [];\n",
      "utf8",
    );

    const packed = packKvpkgFromDirectory(srcDir, {
      validateManifest: validatePluginManifest,
    });
    const kvpkgPath = join(tempDir, "comic-ocr.kvpkg");
    writeFileSync(kvpkgPath, packed.bundleBytes);

    const previewEn = await previewKvpkgAssociation(kvpkgPath, "en", {
      verifyIntegrity: true,
    });
    expect(previewEn.manifest.id).toBe("org.kveria.comic-ocr");
    expect(previewEn.bundleSha256).toBe(packed.bundleSha256);
    expect(previewEn.manifestSha256).toBe(packed.manifestSha256);
    expect(previewEn.hasHighRiskCapabilities).toBe(false);
    expect(previewEn.capabilities.map((c) => c.label)).toEqual([
      CAPABILITY_LABELS.en["vault:read"].label,
      CAPABILITY_LABELS.en["llm:embed"].label,
      CAPABILITY_LABELS.en["ui:panel"].label,
    ]);

    // Embedded SVG preview icon must also be XSS-sanitized
    const iconSvg = new TextDecoder().decode(previewEn.icon?.data);
    expect(iconSvg.toLowerCase()).not.toContain("<script");
    expect(iconSvg.toLowerCase()).not.toContain("onload");
    expect(iconSvg).toContain("<circle");

    const previewZh = await previewKvpkgAssociation(kvpkgPath, "zh-CN");
    expect(previewZh.locale).toBe("zh-CN");
    expect(previewZh.capabilities[0]?.label).toBe(
      CAPABILITY_LABELS["zh-CN"]["vault:read"].label,
    );
    expect(previewZh.capabilitySummary).toContain(
      CAPABILITY_LABELS["zh-CN"]["ui:panel"].label,
    );
  });
});
