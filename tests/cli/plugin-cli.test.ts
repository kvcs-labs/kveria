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
import { gzipSync } from "node:zlib";
import { resolveKveriaPaths, type EnvMap } from "@kveria/core";
import {
  compressKvpkgGzip,
  encodePosixTar,
  type KvpkgManifestData,
} from "@kveria/plugin-host";
import {
  runCli,
  runCliAsync,
  type PluginCliErrorReport,
  type PluginInstallJsonReport,
  type PluginPackJsonReport,
  type PluginVerifyJsonReport,
} from "../../packages/cli/src/index.ts";

const TEXT_ENCODER = new TextEncoder();
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-cli-plugin-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function createIsolatedEnv(rootDir: string): EnvMap {
  const configDir = join(rootDir, "config");
  const dataDir = join(rootDir, "data");
  const stateDir = join(rootDir, "state");
  const cacheDir = join(rootDir, "cache");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });

  return {
    HOME: rootDir,
    KVERIA_CONFIG_PATH: configDir,
    KVERIA_DATA_PATH: dataDir,
    KVERIA_STATE_PATH: stateDir,
    KVERIA_CACHE_PATH: cacheDir,
  };
}

function makeSampleManifest(
  overrides: Partial<KvpkgManifestData> = {},
): KvpkgManifestData {
  return {
    id: "org.kveria.sample-cli-plugin",
    name: "Sample CLI Plugin",
    version: "1.2.3",
    kind: "ingestor",
    runtime: "sidecar",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read", "process:spawn"],
    platforms: ["linux-x64"],
    ...overrides,
  };
}

function createSamplePluginDir(
  parentDir: string,
  manifestOverrides: Partial<KvpkgManifestData> = {},
): {
  readonly pluginDir: string;
  readonly manifest: KvpkgManifestData;
} {
  const pluginDir = join(parentDir, "plugin-src");
  mkdirSync(join(pluginDir, "dist"), { recursive: true });
  mkdirSync(join(pluginDir, "bin"), { recursive: true });

  const manifest = makeSampleManifest(manifestOverrides);
  const manifestPath = join(pluginDir, "manifest.json");
  const indexPath = join(pluginDir, "dist", "index.js");
  const binPath = join(pluginDir, "bin", "worker.sh");
  const readmePath = join(pluginDir, "README.md");

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  writeFileSync(indexPath, "export const pluginReady = true;\n", "utf8");
  writeFileSync(binPath, "#!/usr/bin/env sh\necho ok\n", "utf8");
  writeFileSync(readmePath, "# Sample CLI Plugin\n", "utf8");

  // Deliberately grant overly permissive bits in source to confirm pack/install
  // normalize to deterministic 0o644 / 0o755 without inheriting unsafe modes.
  chmodSync(indexPath, 0o666);
  chmodSync(readmePath, 0o666);
  chmodSync(binPath, 0o777);

  return { pluginDir, manifest };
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
      `${((options.mode ?? 0o644) & 0o777).toString(8).padStart(7, "0")}\0`,
    ),
    100,
  );
  header.set(TEXT_ENCODER.encode("0000000\0"), 108);
  header.set(TEXT_ENCODER.encode("0000000\0"), 116);
  header.set(
    TEXT_ENCODER.encode(`${options.size.toString(8).padStart(11, "0")}\0`),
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@kveria/cli Offline Plugin Commands", () => {
  test("advertises plugin commands in help and enforces async dispatch", async () => {
    const helpRes = runCli(["--help"]);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain("kveria plugin pack");
    expect(helpRes.stdout).toContain("kveria plugin verify");
    expect(helpRes.stdout).toContain("kveria plugin install");

    const syncRes = runCli(["plugin", "pack"]);
    expect(syncRes.exitCode).toBe(1);
    expect(syncRes.stderr).toContain("asynchronous");

    const pluginHelpRes = await runCliAsync(["plugin", "--help"]);
    expect(pluginHelpRes.exitCode).toBe(0);
    expect(pluginHelpRes.stdout).toContain("plugin pack");
    expect(pluginHelpRes.stdout).toContain("plugin verify");
    expect(pluginHelpRes.stdout).toContain("plugin install");

    const missingSubRes = await runCliAsync(["plugin", "--json"]);
    expect(missingSubRes.exitCode).toBe(1);
    const missingErr = JSON.parse(missingSubRes.stderr) as PluginCliErrorReport;
    expect(missingErr.ok).toBe(false);
    expect(missingErr.error.code).toBe("INVALID_SUBCOMMAND");
    expect(missingErr.error.message).toBe("Missing plugin subcommand.");

    const unknownSubRes = await runCliAsync(["plugin", "publish"]);
    expect(unknownSubRes.exitCode).toBe(1);
    expect(unknownSubRes.stderr).toContain("INVALID_SUBCOMMAND");
    expect(unknownSubRes.stderr).toContain(
      "Unknown plugin subcommand: publish",
    );
  });

  test("packs deterministically with default '.' and default output path, verifies, and installs offline with POSIX modes", async () => {
    const rootDir = makeTempDir();
    const env = createIsolatedEnv(rootDir);
    const { pluginDir, manifest } = createSamplePluginDir(rootDir);

    // 1. Default dir "." and default output "<id>-<version>.kvpkg" in cwd.
    const defaultPackRes = await runCliAsync(
      ["plugin", "pack", "--json"],
      env,
      pluginDir,
    );
    expect(defaultPackRes.exitCode).toBe(0);
    expect(defaultPackRes.stderr).toBe("");
    const defaultPackJson = JSON.parse(
      defaultPackRes.stdout,
    ) as PluginPackJsonReport;
    const expectedDefaultPath = join(
      pluginDir,
      `${manifest.id}-${manifest.version}.kvpkg`,
    );
    expect(defaultPackJson.ok).toBe(true);
    expect(defaultPackJson.action).toBe("pack");
    expect(defaultPackJson.sourceDir).toBe(pluginDir);
    expect(defaultPackJson.outputPath).toBe(expectedDefaultPath);
    expect(defaultPackJson.id).toBe(manifest.id);
    expect(defaultPackJson.version).toBe(manifest.version);
    expect(defaultPackJson.runtime).toBe("sidecar");
    expect(existsSync(expectedDefaultPath)).toBe(true);
    expect(statSync(expectedDefaultPath).mode & 0o777).toBe(0o644);

    // Remove the generated default bundle from pluginDir so re-packing produces identical inputs.
    const defaultBundleBytes = new Uint8Array(
      readFileSync(expectedDefaultPath),
    );
    rmSync(expectedDefaultPath);

    // 2. Explicit dir and -o <file.kvpkg> output path produce identical bytes/hash.
    const explicitOutPath = join(rootDir, "artifacts", "custom-bundle.kvpkg");
    const explicitPackRes = await runCliAsync(
      ["plugin", "pack", pluginDir, "-o", explicitOutPath],
      env,
      rootDir,
    );
    expect(explicitPackRes.exitCode).toBe(0);
    expect(explicitPackRes.stdout).toContain(`Packed Plugin: ${manifest.id}@`);
    expect(explicitPackRes.stdout).toContain(defaultPackJson.bundleSha256);
    expect(existsSync(explicitOutPath)).toBe(true);
    const explicitBundleBytes = new Uint8Array(readFileSync(explicitOutPath));
    expect(explicitBundleBytes).toEqual(defaultBundleBytes);
    expect(sha256Hex(explicitBundleBytes)).toBe(defaultPackJson.bundleSha256);

    // 3. Verify with --json and uppercase --expected-sha256.
    const verifyJsonRes = await runCliAsync(
      [
        "plugin",
        "verify",
        explicitOutPath,
        "--expected-sha256",
        defaultPackJson.bundleSha256.toUpperCase(),
        "--json",
      ],
      env,
      rootDir,
    );
    expect(verifyJsonRes.exitCode).toBe(0);
    const verifyJson = JSON.parse(
      verifyJsonRes.stdout,
    ) as PluginVerifyJsonReport;
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.action).toBe("verify");
    expect(verifyJson.manifest.id).toBe(manifest.id);
    expect(verifyJson.manifest.version).toBe(manifest.version);
    expect(verifyJson.bundleSha256).toBe(defaultPackJson.bundleSha256);
    expect(verifyJson.manifestSha256).toBe(defaultPackJson.manifestSha256);
    expect(verifyJson.fileCount).toBe(5);
    expect(verifyJson.totalBytes).toBeGreaterThan(0);
    expect(verifyJson.capabilities).toEqual(["vault:read", "process:spawn"]);

    // Verify human output contains metadata, SHA-256, counts, and capabilities.
    const verifyHumanRes = await runCliAsync(
      ["plugin", "verify", explicitOutPath],
      env,
      rootDir,
    );
    expect(verifyHumanRes.exitCode).toBe(0);
    expect(verifyHumanRes.stdout).toContain(manifest.id);
    expect(verifyHumanRes.stdout).toContain(defaultPackJson.bundleSha256);
    expect(verifyHumanRes.stdout).toContain("Files: 5");
    expect(verifyHumanRes.stdout).toContain("vault:read, process:spawn");

    // 4. Install into default resolveKveriaPaths(env).pluginsDir.
    const installRes = await runCliAsync(
      [
        "plugin",
        "install",
        explicitOutPath,
        "--expected-sha256",
        defaultPackJson.bundleSha256,
        "--json",
      ],
      env,
      rootDir,
    );
    expect(installRes.exitCode).toBe(0);
    const installJson = JSON.parse(
      installRes.stdout,
    ) as PluginInstallJsonReport;
    const expectedPluginsDir = resolveKveriaPaths(env).pluginsDir;
    const expectedInstallDir = join(
      expectedPluginsDir,
      manifest.id,
      manifest.version,
    );
    expect(installJson.ok).toBe(true);
    expect(installJson.pluginsDir).toBe(expectedPluginsDir);
    expect(installJson.installDir).toBe(expectedInstallDir);
    expect(installJson.bundleSha256).toBe(defaultPackJson.bundleSha256);
    expect(existsSync(installJson.lockFilePath)).toBe(true);

    // 5. Verify exact POSIX file permissions on Linux (0o755 vs 0o644) and safe dir bits.
    const installedManifest = join(expectedInstallDir, "manifest.json");
    const installedChecksums = join(expectedInstallDir, "CHECKSUMS.sha256");
    const installedIndex = join(expectedInstallDir, "dist", "index.js");
    const installedReadme = join(expectedInstallDir, "README.md");
    const installedBin = join(expectedInstallDir, "bin", "worker.sh");
    const installedDistDir = join(expectedInstallDir, "dist");
    const installedBinDir = join(expectedInstallDir, "bin");

    expect(statSync(installedManifest).mode & 0o777).toBe(0o644);
    expect(statSync(installedChecksums).mode & 0o777).toBe(0o644);
    expect(statSync(installedIndex).mode & 0o777).toBe(0o644);
    expect(statSync(installedReadme).mode & 0o777).toBe(0o644);
    expect(statSync(installJson.lockFilePath).mode & 0o777).toBe(0o644);
    expect(statSync(installedBin).mode & 0o777).toBe(0o755);

    expect(statSync(expectedInstallDir).isDirectory()).toBe(true);
    expect(statSync(expectedInstallDir).mode & 0o022).toBe(0);
    expect(statSync(installedDistDir).isDirectory()).toBe(true);
    expect(statSync(installedDistDir).mode & 0o022).toBe(0);
    expect(statSync(installedBinDir).isDirectory()).toBe(true);
    expect(statSync(installedBinDir).mode & 0o022).toBe(0);
  });

  test("refuses overwrite without --force and overwrites cleanly with --force and --plugins-dir", async () => {
    const rootDir = makeTempDir();
    const env = createIsolatedEnv(rootDir);
    const { pluginDir, manifest } = createSamplePluginDir(rootDir);
    const customPluginsDir = join(rootDir, "custom-plugins");
    const bundlePath = join(rootDir, "bundle.kvpkg");

    const packRes = await runCliAsync(
      ["plugin", "pack", pluginDir, "-o", bundlePath],
      env,
      rootDir,
    );
    expect(packRes.exitCode).toBe(0);

    const firstInstall = await runCliAsync(
      ["plugin", "install", bundlePath, "--plugins-dir", customPluginsDir],
      env,
      rootDir,
    );
    expect(firstInstall.exitCode).toBe(0);
    expect(firstInstall.stdout).toContain(`Installed Plugin: ${manifest.id}@`);

    const installDir = join(customPluginsDir, manifest.id, manifest.version);
    const sentinelFile = join(installDir, "sentinel.txt");
    writeFileSync(sentinelFile, "keep-until-force\n", "utf8");

    // Second install without --force must refuse overwrite and clean up staging.
    const secondInstall = await runCliAsync(
      [
        "plugin",
        "install",
        bundlePath,
        "--plugins-dir",
        customPluginsDir,
        "--json",
      ],
      env,
      rootDir,
    );
    expect(secondInstall.exitCode).toBe(1);
    const conflictErr = JSON.parse(
      secondInstall.stderr,
    ) as PluginCliErrorReport;
    expect(conflictErr.ok).toBe(false);
    expect(conflictErr.action).toBe("install");
    expect(conflictErr.error.code).toBe("TARGET_EXISTS");
    expect(existsSync(sentinelFile)).toBe(true);

    const stagingLeftovers = readdirSync(customPluginsDir).filter((name) =>
      name.startsWith(".staging-"),
    );
    expect(stagingLeftovers).toEqual([]);

    // Install with --force succeeds and replaces installation cleanly.
    const forcedInstall = await runCliAsync(
      [
        "plugin",
        "install",
        bundlePath,
        `--plugins-dir=${customPluginsDir}`,
        "--force",
        "--json",
      ],
      env,
      rootDir,
    );
    expect(forcedInstall.exitCode).toBe(0);
    expect(existsSync(sentinelFile)).toBe(false);
    expect(existsSync(join(installDir, "dist", "index.js"))).toBe(true);

    // Relative KVERIA_DATA_PATH resolves default pluginsDir against cwd.
    const relEnv: EnvMap = {
      ...env,
      KVERIA_DATA_PATH: "rel-data",
    };
    const relInstallRes = await runCliAsync(
      ["plugin", "install", bundlePath, "--json"],
      relEnv,
      rootDir,
    );
    expect(relInstallRes.exitCode).toBe(0);
    const relInstallJson = JSON.parse(
      relInstallRes.stdout,
    ) as PluginInstallJsonReport;
    expect(relInstallJson.pluginsDir).toBe(
      join(rootDir, "rel-data", "plugins"),
    );
    expect(
      existsSync(join(relInstallJson.installDir, "dist", "index.js")),
    ).toBe(true);
  });

  test("rejects --expected-sha256 mismatches and tampered, Tar-Slip, symlink, and bomb archives", async () => {
    const rootDir = makeTempDir();
    const env = createIsolatedEnv(rootDir);
    const { pluginDir } = createSamplePluginDir(rootDir, {
      runtime: "js-utility",
      capabilities: ["vault:read"],
    });
    const bundlePath = join(rootDir, "valid.kvpkg");
    const pluginsDir = join(rootDir, "plugins");

    const packRes = await runCliAsync(
      ["plugin", "pack", pluginDir, "-o", bundlePath, "--json"],
      env,
      rootDir,
    );
    expect(packRes.exitCode).toBe(0);

    // 1. Expected SHA-256 mismatch on verify & install
    const wrongSha = "0".repeat(64);
    const verifyMismatch = await runCliAsync(
      ["plugin", "verify", bundlePath, "--expected-sha256", wrongSha, "--json"],
      env,
      rootDir,
    );
    expect(verifyMismatch.exitCode).toBe(1);
    expect(
      (JSON.parse(verifyMismatch.stderr) as PluginCliErrorReport).error.code,
    ).toBe("BUNDLE_HASH_MISMATCH");

    const installMismatch = await runCliAsync(
      [
        "plugin",
        "install",
        bundlePath,
        "--plugins-dir",
        pluginsDir,
        "--expected-sha256",
        wrongSha,
        "--json",
      ],
      env,
      rootDir,
    );
    expect(installMismatch.exitCode).toBe(1);
    expect(
      (JSON.parse(installMismatch.stderr) as PluginCliErrorReport).error.code,
    ).toBe("BUNDLE_HASH_MISMATCH");
    expect(existsSync(pluginsDir)).toBe(false);

    // 2. Modified CHECKSUMS.sha256 / tampered payload
    const manifestBytes = TEXT_ENCODER.encode(
      JSON.stringify(
        makeSampleManifest({
          runtime: "js-utility",
          capabilities: ["vault:read"],
        }),
      ),
    );
    const indexBytes = TEXT_ENCODER.encode("export const tampered = true;\n");
    const tamperedBundlePath = join(rootDir, "tampered.kvpkg");
    const tamperedTar = encodePosixTar([
      { path: "manifest.json", data: manifestBytes },
      {
        path: "CHECKSUMS.sha256",
        data: TEXT_ENCODER.encode(`${"a".repeat(64)}  dist/index.js\n`),
      },
      { path: "dist/index.js", data: indexBytes },
    ]);
    writeFileSync(tamperedBundlePath, compressKvpkgGzip(tamperedTar));

    const verifyTampered = await runCliAsync(
      ["plugin", "verify", tamperedBundlePath, "--json"],
      env,
      rootDir,
    );
    expect(verifyTampered.exitCode).toBe(1);
    expect(
      (JSON.parse(verifyTampered.stderr) as PluginCliErrorReport).error.code,
    ).toBe("CHECKSUM_MISMATCH");

    // 3. Tar-Slip traversal entry
    const slipBundlePath = join(rootDir, "tarslip.kvpkg");
    const slipPayload = TEXT_ENCODER.encode("pwned\n");
    const slipHeader = buildRawUstarHeader({
      name: "../escape.txt",
      size: slipPayload.length,
      typeflag: "0",
    });
    const slipBlock = new Uint8Array(512);
    slipBlock.set(slipPayload, 0);
    const slipTar = wrapRawTarWithEof([slipHeader, slipBlock]);
    writeFileSync(slipBundlePath, compressKvpkgGzip(slipTar));

    const verifySlip = await runCliAsync(
      ["plugin", "verify", slipBundlePath, "--json"],
      env,
      rootDir,
    );
    expect(verifySlip.exitCode).toBe(1);
    expect(
      (JSON.parse(verifySlip.stderr) as PluginCliErrorReport).error.code,
    ).toBe("TAR_SLIP");

    const installSlip = await runCliAsync(
      [
        "plugin",
        "install",
        slipBundlePath,
        "--plugins-dir",
        pluginsDir,
        "--json",
      ],
      env,
      rootDir,
    );
    expect(installSlip.exitCode).toBe(1);
    expect(
      (JSON.parse(installSlip.stderr) as PluginCliErrorReport).error.code,
    ).toBe("TAR_SLIP");
    expect(existsSync(join(rootDir, "escape.txt"))).toBe(false);

    // 4. Symlink entry inside tar archive
    const symlinkBundlePath = join(rootDir, "symlink.kvpkg");
    const symlinkHeader = buildRawUstarHeader({
      name: "dist/link.js",
      size: 0,
      typeflag: "2",
      linkname: "/etc/passwd",
    });
    writeFileSync(
      symlinkBundlePath,
      compressKvpkgGzip(wrapRawTarWithEof([symlinkHeader])),
    );

    const verifySymlink = await runCliAsync(
      ["plugin", "verify", symlinkBundlePath, "--json"],
      env,
      rootDir,
    );
    expect(verifySymlink.exitCode).toBe(1);
    expect(
      (JSON.parse(verifySymlink.stderr) as PluginCliErrorReport).error.code,
    ).toBe("UNSUPPORTED_TAR_ENTRY");

    // 5. Decompression bomb (compression ratio > 100:1 on >= 4096 compressed bytes)
    const bombBundlePath = join(rootDir, "bomb.kvpkg");
    const incompressible = randomBytes(6000);
    const zeroPadding = new Uint8Array(1024 * 1024);
    const bombInput = new Uint8Array(
      incompressible.length + zeroPadding.length,
    );
    bombInput.set(incompressible, 0);
    bombInput.set(zeroPadding, incompressible.length);
    const bombGzip = new Uint8Array(gzipSync(bombInput, { level: 9 }));
    expect(bombGzip.length).toBeGreaterThanOrEqual(4096);
    writeFileSync(bombBundlePath, bombGzip);

    const verifyBomb = await runCliAsync(
      ["plugin", "verify", bombBundlePath, "--json"],
      env,
      rootDir,
    );
    expect(verifyBomb.exitCode).toBe(1);
    expect(
      (JSON.parse(verifyBomb.stderr) as PluginCliErrorReport).error.code,
    ).toBe("DECOMPRESSION_BOMB");
  });

  test("rejects invalid plugin manifests, broken symlinks during pack, and invalid CLI args", async () => {
    const rootDir = makeTempDir();
    const env = createIsolatedEnv(rootDir);

    // Invalid manifest: sidecar without process:spawn
    const badManifestDir = join(rootDir, "bad-manifest");
    mkdirSync(join(badManifestDir, "dist"), { recursive: true });
    writeFileSync(
      join(badManifestDir, "manifest.json"),
      JSON.stringify(
        makeSampleManifest({
          runtime: "sidecar",
          capabilities: ["vault:read"],
        }),
      ),
      "utf8",
    );
    writeFileSync(join(badManifestDir, "dist", "index.js"), "export {};\n");

    const badPack = await runCliAsync(
      ["plugin", "pack", badManifestDir, "--json"],
      env,
      rootDir,
    );
    expect(badPack.exitCode).toBe(1);
    expect(
      (JSON.parse(badPack.stderr) as PluginCliErrorReport).error.code,
    ).toBe("MANIFEST_INVALID");

    // Broken symlink in source dir
    const brokenLinkDir = join(rootDir, "broken-link-src");
    mkdirSync(join(brokenLinkDir, "dist"), { recursive: true });
    writeFileSync(
      join(brokenLinkDir, "manifest.json"),
      JSON.stringify(
        makeSampleManifest({
          runtime: "js-utility",
          capabilities: ["vault:read"],
        }),
      ),
      "utf8",
    );
    writeFileSync(join(brokenLinkDir, "dist", "index.js"), "export {};\n");
    symlinkSync(
      join(rootDir, "does-not-exist"),
      join(brokenLinkDir, "dist", "broken.js"),
    );

    const brokenLinkPack = await runCliAsync(
      ["plugin", "pack", brokenLinkDir, "--json"],
      env,
      rootDir,
    );
    expect(brokenLinkPack.exitCode).toBe(1);
    expect(
      (JSON.parse(brokenLinkPack.stderr) as PluginCliErrorReport).error.code,
    ).toBe("SOURCE_INVALID");

    // Missing file argument & bad --expected-sha256 format
    const missingVerifyArg = await runCliAsync(["plugin", "verify"], env);
    expect(missingVerifyArg.exitCode).toBe(1);
    expect(missingVerifyArg.stderr).toContain("INVALID_ARGUMENT");

    const badShaVerify = await runCliAsync(
      ["plugin", "verify", "missing.kvpkg", "--expected-sha256", "not-hex"],
      env,
    );
    expect(badShaVerify.exitCode).toBe(1);
    expect(badShaVerify.stderr).toContain("64-character hexadecimal");

    const missingFileVerify = await runCliAsync(
      ["plugin", "verify", join(rootDir, "missing.kvpkg"), "--json"],
      env,
    );
    expect(missingFileVerify.exitCode).toBe(1);
    expect(
      (JSON.parse(missingFileVerify.stderr) as PluginCliErrorReport).error.code,
    ).toBe("SOURCE_INVALID");
  });

  test("executes pack, verify, and install end-to-end via the live CLI entrypoint", () => {
    const rootDir = makeTempDir();
    const env = createIsolatedEnv(rootDir);
    const { pluginDir, manifest } = createSamplePluginDir(rootDir);
    const cliEntry = resolve(
      import.meta.dir,
      "../../packages/cli/src/index.ts",
    );
    const outBundle = join(rootDir, "live.kvpkg");

    const spawnEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (v !== undefined) {
        spawnEnv[k] = v;
      }
    }
    if (process.env.PATH !== undefined) {
      spawnEnv.PATH = process.env.PATH;
    }

    const packProc = Bun.spawnSync(
      ["bun", cliEntry, "plugin", "pack", ".", "-o", outBundle, "--json"],
      { cwd: pluginDir, env: spawnEnv, stdout: "pipe", stderr: "pipe" },
    );
    expect(packProc.exitCode).toBe(0);
    const packPayload = JSON.parse(
      new TextDecoder().decode(packProc.stdout),
    ) as PluginPackJsonReport;

    const verifyProc = Bun.spawnSync(
      [
        "bun",
        cliEntry,
        "plugin",
        "verify",
        outBundle,
        "--expected-sha256",
        packPayload.bundleSha256,
        "--json",
      ],
      { cwd: rootDir, env: spawnEnv, stdout: "pipe", stderr: "pipe" },
    );
    expect(verifyProc.exitCode).toBe(0);

    const installProc = Bun.spawnSync(
      ["bun", cliEntry, "plugin", "install", outBundle, "--json"],
      { cwd: rootDir, env: spawnEnv, stdout: "pipe", stderr: "pipe" },
    );
    expect(installProc.exitCode).toBe(0);
    const installPayload = JSON.parse(
      new TextDecoder().decode(installProc.stdout),
    ) as PluginInstallJsonReport;
    expect(installPayload.id).toBe(manifest.id);
    expect(
      existsSync(join(installPayload.installDir, "bin", "worker.sh")),
    ).toBe(true);
    expect(
      statSync(join(installPayload.installDir, "bin", "worker.sh")).mode &
        0o777,
    ).toBe(0o755);
  });
});
