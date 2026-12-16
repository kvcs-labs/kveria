import { afterEach, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync, zstdCompressSync } from "node:zlib";
import {
  compressKvpkgGzip,
  DEFAULT_KVPKG_MAX_BYTES,
  DEFAULT_KVPKG_MAX_COMPRESSION_RATIO,
  DEFAULT_KVPKG_MAX_ENTRIES,
  encodePosixTar,
  installKvpkgAtomically,
  KvpkgError,
  type KvpkgErrorCode,
  type KvpkgManifestData,
  packKvpkgFromDirectory,
  packKvpkgFromEntries,
  previewKvpkg,
  SIDECAR_KVPKG_MAX_BYTES,
  streamParsePosixTar,
  type TarEntryInput,
  validateTarEntryPath,
  verifyKvpkg,
} from "@kveria/plugin-host";
import { validatePluginManifest } from "@kveria/plugin-sdk";

const TEXT_ENCODER = new TextEncoder();
const createdTempDirs: string[] = [];

function makeTempDir(prefix = "kveria-kvpkg-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeSampleManifest(
  overrides: Partial<KvpkgManifestData> = {},
): KvpkgManifestData {
  return {
    id: "org.kveria.sample-kvpkg",
    name: "Sample KVPKG Plugin",
    version: "1.2.3",
    kind: "ingestor",
    runtime: "js-utility",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    ...overrides,
  };
}

function buildRawUstarHeader(options: {
  readonly name: string;
  readonly size: number;
  readonly typeflag: string;
  readonly mode?: number;
  readonly linkname?: string;
}): Uint8Array {
  const header = new Uint8Array(512);
  header.set(TEXT_ENCODER.encode(options.name), 0);
  header.set(
    TEXT_ENCODER.encode(
      ((options.mode ?? 0o644) & 0o777).toString(8).padStart(7, "0") + "\0",
    ),
    100,
  );
  header.set(TEXT_ENCODER.encode("0000000\0"), 108);
  header.set(TEXT_ENCODER.encode("0000000\0"), 116);
  header.set(
    TEXT_ENCODER.encode(options.size.toString(8).padStart(11, "0") + "\0"),
    124,
  );
  header.set(TEXT_ENCODER.encode("00000000000\0"), 136);
  header.fill(0x20, 148, 156);
  header[156] = options.typeflag.charCodeAt(0);
  if (options.linkname !== undefined) {
    header.set(TEXT_ENCODER.encode(options.linkname), 157);
  }
  header.set(TEXT_ENCODER.encode("ustar\0"), 257);
  header.set(TEXT_ENCODER.encode("00"), 263);

  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += header[i] ?? 0;
  }
  header.set(TEXT_ENCODER.encode(sum.toString(8).padStart(6, "0")), 148);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function wrapRawTarWithEof(blocks: readonly Uint8Array[]): Uint8Array {
  const eof = new Uint8Array(1024);
  const totalLen =
    blocks.reduce((acc, block) => acc + block.length, 0) + eof.length;
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.length;
  }
  out.set(eof, offset);
  return out;
}

async function expectKvpkgErrorCode(
  fn: () => unknown,
  expectedCode: KvpkgErrorCode,
): Promise<KvpkgError> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(KvpkgError);
    const kvpkgErr = error as KvpkgError;
    expect(kvpkgErr.code).toBe(expectedCode);
    return kvpkgErr;
  }
  throw new Error(
    `Expected KvpkgError("${expectedCode}"), but operation succeeded.`,
  );
}

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@kveria/core .kvpkg archive format, security, and atomic install", () => {
  test("exports expected default limits and validates long USTAR paths deterministically", () => {
    expect(DEFAULT_KVPKG_MAX_BYTES).toBe(50 * 1024 * 1024);
    expect(SIDECAR_KVPKG_MAX_BYTES).toBe(250 * 1024 * 1024);
    expect(DEFAULT_KVPKG_MAX_ENTRIES).toBe(2048);
    expect(DEFAULT_KVPKG_MAX_COMPRESSION_RATIO).toBe(100);

    expect(validateTarEntryPath("./dist/index.js")).toBe("dist/index.js");

    const deepPrefix = "assets/" + "nested-segment-".repeat(6) + "folder";
    const longPath = `${deepPrefix}/worker-module.js`;
    expect(longPath.length).toBeGreaterThan(100);

    const payload = TEXT_ENCODER.encode("export const ok = true;\n");
    const tar = encodePosixTar([
      { path: longPath, data: payload, mode: 0o644 },
    ]);
    const seen: string[] = [];
    const res = streamParsePosixTar(
      tar,
      { maxEntries: 10, maxTotalUncompressedBytes: 1024 * 1024 },
      (header, data) => {
        seen.push(header.path);
        expect(data).toEqual(payload);
      },
    );
    expect(seen).toEqual([longPath]);
    expect(res.entriesRead).toBe(1);
    expect(res.stoppedEarly).toBe(false);
  });

  test("packs a directory deterministically and preserves 0o755 executable permissions through install", async () => {
    const srcDir = makeTempDir("kveria-kvpkg-src-");
    const pluginsDir = makeTempDir("kveria-kvpkg-plugins-");

    mkdirSync(join(srcDir, "dist"), { recursive: true });
    mkdirSync(join(srcDir, "bin"), { recursive: true });

    const manifest = makeSampleManifest({
      runtime: "sidecar",
      capabilities: ["vault:read", "process:spawn"],
      entryPoint: "bin/plugin-worker",
    });
    writeFileSync(
      join(srcDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    writeFileSync(
      join(srcDir, "CHECKSUMS.sha256"),
      "0".repeat(64) + "  stale.txt\n",
      "utf8",
    );
    writeFileSync(
      join(srcDir, "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      "utf8",
    );
    writeFileSync(join(srcDir, "LICENSE"), "Apache-2.0\n", "utf8");
    writeFileSync(join(srcDir, "README.md"), "# Sample\n", "utf8");
    writeFileSync(join(srcDir, "dist", "helper.js"), "export {};\n", "utf8");

    const binPath = join(srcDir, "bin", "plugin-worker");
    writeFileSync(binPath, "#!/usr/bin/env sh\necho ok\n", "utf8");
    chmodSync(binPath, 0o755);

    const packedA = packKvpkgFromDirectory(srcDir, {
      validateManifest: validatePluginManifest,
    });
    const packedB = packKvpkgFromDirectory(srcDir, {
      validateManifest: validatePluginManifest,
    });

    expect(packedA.bundleSha256).toBe(packedB.bundleSha256);
    expect(packedA.bundleBytes).toEqual(packedB.bundleBytes);
    expect(packedA.entryPaths).toEqual([
      "manifest.json",
      "CHECKSUMS.sha256",
      "icon.svg",
      "LICENSE",
      "README.md",
      "bin/plugin-worker",
      "dist/helper.js",
    ]);

    const installResult = await installKvpkgAtomically({
      bundleBytes: packedA.bundleBytes,
      pluginsDir,
      expectedBundleSha256: packedA.bundleSha256,
      trustLevel: "official",
      validateManifest: validatePluginManifest,
    });

    const installedBin = join(installResult.installDir, "bin", "plugin-worker");
    const installedHelper = join(installResult.installDir, "dist", "helper.js");
    expect(statSync(installedBin).mode & 0o111).not.toBe(0);
    expect(statSync(installedHelper).mode & 0o111).toBe(0);

    const lockJson = JSON.parse(
      readFileSync(installResult.lockFilePath, "utf8"),
    ) as Record<string, unknown>;
    expect(lockJson.id).toBe(manifest.id);
    expect(lockJson.version).toBe(manifest.version);
    expect(lockJson.runtime).toBe("sidecar");
    expect(lockJson.bundleSha256).toBe(packedA.bundleSha256);
    expect(lockJson.manifestSha256).toBe(packedA.manifestSha256);
    expect(lockJson.checksumsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(lockJson.trustLevel).toBe("official");
  });

  test("confines packKvpkgFromDirectory to canonical source directory and rejects escaping symlinks", async () => {
    const srcDir = makeTempDir("kveria-kvpkg-symlink-src-");
    const externalDir = makeTempDir("kveria-kvpkg-symlink-ext-");

    mkdirSync(join(srcDir, "dist"), { recursive: true });
    writeFileSync(
      join(srcDir, "manifest.json"),
      JSON.stringify(makeSampleManifest()),
      "utf8",
    );
    writeFileSync(
      join(srcDir, "dist", "index.js"),
      "export const safe = true;\n",
      "utf8",
    );
    writeFileSync(join(externalDir, "secret.txt"), "external-secret\n", "utf8");

    // Regular files still pack cleanly.
    const baseline = packKvpkgFromDirectory(srcDir);
    expect(baseline.entryPaths).toContain("manifest.json");
    expect(baseline.entryPaths).toContain("dist/index.js");

    // File symlink escaping the source directory must be rejected.
    const leakingFileLink = join(srcDir, "dist", "leak.txt");
    symlinkSync(join(externalDir, "secret.txt"), leakingFileLink);
    await expectKvpkgErrorCode(
      () => packKvpkgFromDirectory(srcDir),
      "SOURCE_INVALID",
    );
    rmSync(leakingFileLink);

    // Directory symlink escaping the source directory must be rejected.
    const leakingDirLink = join(srcDir, "dist", "external-dir");
    symlinkSync(externalDir, leakingDirLink);
    await expectKvpkgErrorCode(
      () => packKvpkgFromDirectory(srcDir),
      "SOURCE_INVALID",
    );
    rmSync(leakingDirLink);

    // Internal file symlinks resolve to their target content and internal
    // directory symlink loops are skipped deterministically.
    const internalFileLink = join(srcDir, "dist", "alias.js");
    symlinkSync(join(srcDir, "dist", "index.js"), internalFileLink);
    const loopLink = join(srcDir, "dist", "loop");
    symlinkSync(srcDir, loopLink);
    const internalPacked = packKvpkgFromDirectory(srcDir);
    expect(internalPacked.entryPaths).toContain("dist/alias.js");
    expect(internalPacked.entryPaths).not.toContain("dist/loop/manifest.json");
  });

  test("previewKvpkg performs O(1) early-stop extraction on a 40-file bundle", async () => {
    const manifestBytes = TEXT_ENCODER.encode(
      JSON.stringify(makeSampleManifest()),
    );
    const entries: TarEntryInput[] = [
      { path: "manifest.json", data: manifestBytes },
      {
        path: "icon.svg",
        data: TEXT_ENCODER.encode('<svg viewBox="0 0 16 16"></svg>'),
      },
      {
        path: "dist/index.js",
        data: TEXT_ENCODER.encode("export const ready = true;\n"),
      },
    ];
    for (let i = 0; i < 37; i += 1) {
      entries.push({
        path: `assets/chunk-${String(i).padStart(2, "0")}.txt`,
        data: TEXT_ENCODER.encode(`chunk-${i}-` + "x".repeat(4096)),
      });
    }

    const packed = packKvpkgFromEntries(entries);
    expect(packed.entryCount).toBe(41);

    const preview = await previewKvpkg(packed.bundleBytes, {
      validateManifest: validatePluginManifest,
    });
    expect(preview.entriesRead).toBeLessThanOrEqual(3);
    expect(preview.stoppedEarly).toBe(true);
    expect(preview.manifest.id).toBe("org.kveria.sample-kvpkg");
    expect(preview.manifestSha256).toBe(packed.manifestSha256);
    expect(preview.bundleSha256).toBe(packed.bundleSha256);
    expect(preview.compression).toBe("gzip");
    expect(preview.checksumEntryCount).toBe(40);
    expect(preview.icon?.path).toBe("icon.svg");
    expect(new TextDecoder().decode(preview.icon?.data)).toContain("<svg");
  });

  test("verifies a bundle produced by Bun.Archive (gzip interoperability) and zstd bundles", async () => {
    const manifestBytes = TEXT_ENCODER.encode(
      JSON.stringify(makeSampleManifest()),
    );
    const indexBytes = TEXT_ENCODER.encode("export default function () {}\n");
    const checksumsText = [
      `${sha256Hex(indexBytes)}  dist/index.js\n`,
      `${sha256Hex(manifestBytes)}  manifest.json\n`,
    ].join("");
    const checksumBytes = TEXT_ENCODER.encode(checksumsText);

    const archive = new Bun.Archive(
      {
        "manifest.json": manifestBytes,
        "CHECKSUMS.sha256": checksumBytes,
        "dist/index.js": indexBytes,
      },
      { compress: "gzip" },
    );
    const archiveBytes = await archive.bytes();

    const verified = await verifyKvpkg(archiveBytes, {
      trustLevel: "community",
      validateManifest: validatePluginManifest,
    });
    expect(verified.compression).toBe("gzip");
    expect(verified.trustLevel).toBe("community");
    expect(verified.manifest.id).toBe("org.kveria.sample-kvpkg");
    expect(verified.entries.map((entry) => entry.path)).toEqual([
      "manifest.json",
      "CHECKSUMS.sha256",
      "dist/index.js",
    ]);

    // Also confirm zstd magic + streaming decompression compatibility.
    const zstdTar = encodePosixTar([
      { path: "manifest.json", data: manifestBytes },
      { path: "CHECKSUMS.sha256", data: checksumBytes },
      { path: "dist/index.js", data: indexBytes },
    ]);
    const zstdBytes = new Uint8Array(zstdCompressSync(zstdTar));
    const verifiedZstd = await verifyKvpkg(zstdBytes);
    expect(verifiedZstd.compression).toBe("zstd");
    expect(verifiedZstd.manifest.version).toBe("1.2.3");
  });

  test("atomic staging install cleans up staging directory on overwrite conflict or tampered payload", async () => {
    const pluginsDir = makeTempDir("kveria-kvpkg-atomic-");
    const packed = packKvpkgFromEntries([
      {
        path: "manifest.json",
        data: TEXT_ENCODER.encode(JSON.stringify(makeSampleManifest())),
      },
      {
        path: "dist/index.js",
        data: TEXT_ENCODER.encode("export const v = 1;\n"),
      },
    ]);

    const first = await installKvpkgAtomically({
      bundleBytes: packed.bundleBytes,
      pluginsDir,
    });
    expect(existsSync(first.installDir)).toBe(true);

    // Conflict without overwrite=true must throw TARGET_EXISTS and leave no .staging-* dir.
    await expectKvpkgErrorCode(
      () =>
        installKvpkgAtomically({
          bundleBytes: packed.bundleBytes,
          pluginsDir,
        }),
      "TARGET_EXISTS",
    );
    const leftoverAfterConflict = readdirSync(pluginsDir).filter((name) =>
      name.startsWith(".staging-"),
    );
    expect(leftoverAfterConflict).toEqual([]);

    // Overwrite=true succeeds atomically.
    const second = await installKvpkgAtomically({
      bundleBytes: packed.bundleBytes,
      pluginsDir,
      overwrite: true,
      trustLevel: "community",
    });
    expect(second.lockRecord.trustLevel).toBe("community");

    // Tampered payload leaves zero .staging-* dirs and fails with CHECKSUM_MISMATCH.
    const tamperedTar = encodePosixTar([
      {
        path: "manifest.json",
        data: TEXT_ENCODER.encode(JSON.stringify(makeSampleManifest())),
      },
      {
        path: "CHECKSUMS.sha256",
        data: TEXT_ENCODER.encode(`${"a".repeat(64)}  dist/index.js\n`),
      },
      {
        path: "dist/index.js",
        data: TEXT_ENCODER.encode("export const v = 2;\n"),
      },
    ]);
    const tamperedBundle = compressKvpkgGzip(tamperedTar);

    await expectKvpkgErrorCode(
      () =>
        installKvpkgAtomically({
          bundleBytes: tamperedBundle,
          pluginsDir,
          overwrite: true,
        }),
      "CHECKSUM_MISMATCH",
    );
    const leftoverAfterTamper = readdirSync(pluginsDir).filter((name) =>
      name.startsWith(".staging-"),
    );
    expect(leftoverAfterTamper).toEqual([]);
  });

  test("enforces hard security gates against magic, order, tar-slip, links, bombs, and checksum tampering", async () => {
    const manifestBytes = TEXT_ENCODER.encode(
      JSON.stringify(makeSampleManifest()),
    );
    const indexBytes = TEXT_ENCODER.encode("export const ok = 1;\n");
    const validChecksums = TEXT_ENCODER.encode(
      `${sha256Hex(indexBytes)}  dist/index.js\n${sha256Hex(manifestBytes)}  manifest.json\n`,
    );

    // 1. Wrong magic bytes
    await expectKvpkgErrorCode(
      () => verifyKvpkg(new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
      "INVALID_MAGIC",
    );

    // 2. Wrong entry order (CHECKSUMS.sha256 before manifest.json)
    const wrongOrderTar = encodePosixTar([
      { path: "CHECKSUMS.sha256", data: validChecksums },
      { path: "manifest.json", data: manifestBytes },
      { path: "dist/index.js", data: indexBytes },
    ]);
    await expectKvpkgErrorCode(
      () => verifyKvpkg(compressKvpkgGzip(wrongOrderTar)),
      "INVALID_ORDER",
    );

    // 3. Tar-Slip path validation vectors
    for (const evilPath of [
      "../evil.js",
      "/etc/passwd",
      "dist\\evil.js",
      "C:evil.js",
      "a/./b.js",
      "dir/",
      "bad\0name.js",
    ]) {
      expect(() => validateTarEntryPath(evilPath)).toThrow(KvpkgError);
    }

    // Raw tar containing traversal path bypass attempt
    for (const evilRawPath of [
      "../evil.js",
      "/etc/passwd",
      "dist\\evil.js",
      "C:evil.js",
    ]) {
      const evilTar = wrapRawTarWithEof([
        buildRawUstarHeader({ name: evilRawPath, size: 0, typeflag: "0" }),
      ]);
      await expectKvpkgErrorCode(
        () => verifyKvpkg(compressKvpkgGzip(evilTar)),
        "TAR_SLIP",
      );
    }

    // 4. Symlink (typeflag "2") and hardlink (typeflag "1") rejection
    const symlinkTar = wrapRawTarWithEof([
      buildRawUstarHeader({
        name: "dist/link.js",
        size: 0,
        typeflag: "2",
        linkname: "/etc/passwd",
      }),
    ]);
    await expectKvpkgErrorCode(
      () => verifyKvpkg(compressKvpkgGzip(symlinkTar)),
      "UNSUPPORTED_TAR_ENTRY",
    );

    const hardlinkTar = wrapRawTarWithEof([
      buildRawUstarHeader({
        name: "dist/hard.js",
        size: 0,
        typeflag: "1",
        linkname: "manifest.json",
      }),
    ]);
    await expectKvpkgErrorCode(
      () => verifyKvpkg(compressKvpkgGzip(hardlinkTar)),
      "UNSUPPORTED_TAR_ENTRY",
    );

    // 5. Decompression bomb (small maxUncompressedBytes & ratio > maxCompressionRatio)
    const packedValid = packKvpkgFromEntries([
      { path: "manifest.json", data: manifestBytes },
      { path: "dist/index.js", data: indexBytes },
    ]);
    await expectKvpkgErrorCode(
      () =>
        verifyKvpkg(packedValid.bundleBytes, {
          limits: { maxUncompressedBytes: 512 },
        }),
      "DECOMPRESSION_BOMB",
    );

    const bombPayload = new Uint8Array(600 * 1024);
    const largeIncompressible = randomBytes(6000);
    const combinedBombInput = new Uint8Array(
      largeIncompressible.length + bombPayload.length,
    );
    combinedBombInput.set(largeIncompressible, 0);
    combinedBombInput.set(bombPayload, largeIncompressible.length);
    const ratioBombGzip = new Uint8Array(
      gzipSync(combinedBombInput, { level: 9 }),
    );
    expect(ratioBombGzip.length).toBeGreaterThanOrEqual(4096);

    await expectKvpkgErrorCode(
      () =>
        verifyKvpkg(ratioBombGzip, {
          limits: {
            maxUncompressedBytes: 10 * 1024 * 1024,
            maxCompressionRatio: 20,
          },
        }),
      "DECOMPRESSION_BOMB",
    );

    // 6. Missing checksum entry
    const missingChecksumTar = encodePosixTar([
      { path: "manifest.json", data: manifestBytes },
      {
        path: "CHECKSUMS.sha256",
        data: TEXT_ENCODER.encode(
          `${sha256Hex(manifestBytes)}  manifest.json\n`,
        ),
      },
      { path: "dist/index.js", data: indexBytes },
    ]);
    await expectKvpkgErrorCode(
      () => verifyKvpkg(compressKvpkgGzip(missingChecksumTar)),
      "CHECKSUM_MISMATCH",
    );

    // 7. Extra checksum entry with no file in archive
    const extraChecksumTar = encodePosixTar([
      { path: "manifest.json", data: manifestBytes },
      {
        path: "CHECKSUMS.sha256",
        data: TEXT_ENCODER.encode(
          `${sha256Hex(indexBytes)}  dist/index.js\n${"b".repeat(64)}  dist/ghost.js\n`,
        ),
      },
      { path: "dist/index.js", data: indexBytes },
    ]);
    await expectKvpkgErrorCode(
      () => verifyKvpkg(compressKvpkgGzip(extraChecksumTar)),
      "CHECKSUM_MISMATCH",
    );

    // 8. expectedBundleSha256 mismatch
    await expectKvpkgErrorCode(
      () =>
        verifyKvpkg(packedValid.bundleBytes, {
          expectedBundleSha256: "f".repeat(64),
        }),
      "BUNDLE_HASH_MISMATCH",
    );
  });

  test("trims GNU LongName trailing NULs in O(N) without ReDoS on adversarial NUL payloads", () => {
    // Valid GNU LongName with trailing NUL padding resolves cleanly.
    const validPath = "assets/very-long-directory/nested-module.js";
    const paddedLongName = new Uint8Array(512);
    paddedLongName.set(TEXT_ENCODER.encode(validPath), 0);
    const validLongTar = wrapRawTarWithEof([
      buildRawUstarHeader({
        name: "././@LongLink",
        size: paddedLongName.length,
        typeflag: "L",
      }),
      paddedLongName,
      buildRawUstarHeader({
        name: "fallback.js",
        size: 0,
        typeflag: "0",
      }),
    ]);

    const seen: string[] = [];
    streamParsePosixTar(
      validLongTar,
      { maxEntries: 10, maxTotalUncompressedBytes: 1024 * 1024 },
      (header) => {
        seen.push(header.path);
      },
    );
    expect(seen).toEqual([validPath]);

    // Adversarial payload: 50,000 NUL bytes followed by 'a' (previously triggered /\0+$/ O(N^2) backtracking).
    const adversarialSize = 50_001;
    const adversarialPadded = new Uint8Array(
      Math.ceil(adversarialSize / 512) * 512,
    );
    adversarialPadded[adversarialSize - 1] = 0x61; // 'a'
    const adversarialTar = wrapRawTarWithEof([
      buildRawUstarHeader({
        name: "././@LongLink",
        size: adversarialSize,
        typeflag: "L",
      }),
      adversarialPadded,
      buildRawUstarHeader({
        name: "fallback.js",
        size: 0,
        typeflag: "0",
      }),
    ]);

    const startMs = performance.now();
    expect(() =>
      streamParsePosixTar(
        adversarialTar,
        { maxEntries: 10, maxTotalUncompressedBytes: 1024 * 1024 },
        () => {},
      ),
    ).toThrow(KvpkgError);
    expect(performance.now() - startMs).toBeLessThan(1000);
  });

  test("executes bundled kvpkg module cleanly in a live Node.js subprocess without Bun globals", async () => {
    const outDir = makeTempDir("kveria-kvpkg-node-");
    const entryPath = resolve(
      import.meta.dir,
      "../../packages/plugin-host/src/kvpkg/index.ts",
    );

    const buildResult = await Bun.build({
      entrypoints: [entryPath],
      outdir: outDir,
      target: "node",
      format: "esm",
      minify: false,
    });
    expect(buildResult.success).toBe(true);

    const bundledModulePath = join(outDir, "index.js");
    const pluginsDir = join(outDir, "plugins");
    const runnerPath = join(outDir, "run-in-node.mjs");

    const runnerScript = `
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  packKvpkgFromEntries,
  previewKvpkg,
  verifyKvpkg,
  installKvpkgAtomically,
} from ${JSON.stringify(bundledModulePath)};

assert.equal(typeof globalThis.Bun, "undefined");

const enc = new TextEncoder();
const manifest = {
  id: "org.kveria.node-smoke",
  name: "Node Smoke Plugin",
  version: "0.2.0",
  kind: "retriever",
  runtime: "js-utility",
  entryPoint: "dist/index.js",
  minKveriaVersion: "0.0.1",
  license: "MIT",
  capabilities: ["vault:read"],
};

const packed = packKvpkgFromEntries([
  { path: "manifest.json", data: enc.encode(JSON.stringify(manifest)) },
  { path: "icon.png", data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
  { path: "dist/index.js", data: enc.encode("export const ok = true;\\n") },
  { path: "bin/run.sh", data: enc.encode("#!/bin/sh\\nexit 0\\n"), mode: 0o755 },
]);

const preview = await previewKvpkg(packed.bundleBytes);
assert.equal(preview.manifest.id, manifest.id);
assert.equal(preview.entriesRead, 3);
assert.equal(preview.stoppedEarly, true);
assert.equal(preview.icon?.path, "icon.png");

const verified = await verifyKvpkg(packed.bundleBytes, {
  expectedBundleSha256: packed.bundleSha256,
  trustLevel: "official",
});
assert.equal(verified.entries.length, 5);

const installed = await installKvpkgAtomically({
  bundleBytes: packed.bundleBytes,
  pluginsDir: ${JSON.stringify(pluginsDir)},
  expectedBundleSha256: packed.bundleSha256,
  trustLevel: "official",
});

assert.equal(existsSync(join(installed.installDir, "dist", "index.js")), true);
const lock = JSON.parse(readFileSync(installed.lockFilePath, "utf8"));
assert.equal(lock.bundleSha256, packed.bundleSha256);
process.stdout.write("NODE_KVPKG_OK\\n");
`;

    writeFileSync(runnerPath, runnerScript, "utf8");
    const proc = Bun.spawnSync(["node", runnerPath], {
      stdout: "pipe",
      stderr: "pipe",
    });

    const stdout = new TextDecoder().decode(proc.stdout);
    const stderr = new TextDecoder().decode(proc.stderr);
    expect(stderr).toBe("");
    expect(proc.exitCode).toBe(0);
    expect(stdout.trim()).toBe("NODE_KVPKG_OK");
  });
});
