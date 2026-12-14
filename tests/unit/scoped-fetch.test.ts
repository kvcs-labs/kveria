import { afterEach, describe, expect, test } from "bun:test";
import { createSign, generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPluginHostDispatcher,
  PluginHostError,
  type PluginHostManifest,
  type RegisteredPluginConfig,
} from "@kveria/plugin-host";
import {
  createCredentialVault,
  createHostScopedFetch,
  createK10SafeLogger,
  createTestKeyringAdapter,
  CredentialVaultError,
  redactMetadataForLog,
  redactSecretsForLog,
  resolveProxyForUrl,
  ScopedFetchError,
  validateAndLoadCaPemBundle,
  type K10SafeLogRecord,
  type SafeStorageAdapter,
  type ScopedFetchTransportInit,
} from "../../apps/desktop/electron/index.ts";

const createdTempDirs: string[] = [];
const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> =
  [];

function makeTempDir(prefix = "kveria-scoped-fetch-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdTempDirs.push(dir);
  return dir;
}

function makeIsolatedEnv(baseDir: string) {
  return {
    HOME: join(baseDir, "home"),
    XDG_CONFIG_HOME: join(baseDir, "xdg-config"),
    XDG_DATA_HOME: join(baseDir, "xdg-data"),
    XDG_STATE_HOME: join(baseDir, "xdg-state"),
    XDG_CACHE_HOME: join(baseDir, "xdg-cache"),
    KVERIA_CONFIG_PATH: join(baseDir, "kveria-config"),
    KVERIA_VAULT_PATH: join(baseDir, "kveria-vaults"),
    KVERIA_DATA_PATH: join(baseDir, "kveria-data"),
    KVERIA_STATE_PATH: join(baseDir, "kveria-state"),
    KVERIA_CACHE_PATH: join(baseDir, "kveria-cache"),
  } as const;
}

function derLen(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(...items: Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derTlv(0x31, Buffer.concat(items));
}

function derInt(val: number | Buffer): Buffer {
  const buf = typeof val === "number" ? Buffer.from([val]) : val;
  const padded =
    (buf[0]! & 0x80) !== 0 ? Buffer.concat([Buffer.from([0]), buf]) : buf;
  return derTlv(0x02, padded);
}

function derBitString(content: Buffer): Buffer {
  return derTlv(0x03, Buffer.concat([Buffer.from([0]), content]));
}

function derOid(oid: readonly number[]): Buffer {
  const out = [oid[0]! * 40 + oid[1]!];
  for (let i = 2; i < oid.length; i += 1) {
    let v = oid[i]!;
    const enc: number[] = [v & 0x7f];
    v >>>= 7;
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(...enc);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derUtf8(text: string): Buffer {
  return derTlv(0x0c, Buffer.from(text, "utf8"));
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, "0");
  const yy = String(date.getUTCFullYear()).slice(-2);
  const formatted = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derTlv(0x17, Buffer.from(formatted, "ascii"));
}

function generateTestCaPem(commonName = "Kveria Enterprise Test CA"): string {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const spkiDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const sigAlg = derSeq(derOid([1, 2, 840, 10045, 4, 3, 2]));
  const subject = derSeq(
    derSet(derSeq(derOid([2, 5, 4, 3]), derUtf8(commonName))),
  );
  const validity = derSeq(
    derUtcTime(new Date("2026-01-01T00:00:00Z")),
    derUtcTime(new Date("2030-01-01T00:00:00Z")),
  );
  const tbs = derSeq(
    derTlv(0xa0, derInt(2)),
    derInt(1),
    sigAlg,
    subject,
    validity,
    subject,
    spkiDer,
  );
  const signer = createSign("SHA256");
  signer.update(tbs);
  const sig = signer.sign(privateKey);
  const certDer = derSeq(tbs, sigAlg, derBitString(sig));
  const lines = certDer.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;
}

function makeDummyToken(prefix: string, suffix: string): string {
  return [prefix, suffix].join("-");
}

async function expectPluginHostRejection(
  promise: Promise<unknown>,
): Promise<PluginHostError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PluginHostError);
    return error as PluginHostError;
  }
  throw new Error("Expected promise to reject with PluginHostError.");
}

afterEach(() => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    server?.stop(true);
  }
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("CredentialVault (safeStorage & 0o600 Atomic Persistence)", () => {
  test("preserves zero-config state before writes and stores/lists/deletes with 0o600 permissions", () => {
    const dir = makeTempDir();
    const env = makeIsolatedEnv(dir);
    const keyring = createTestKeyringAdapter();
    const vault = createCredentialVault({
      env,
      safeStorage: keyring,
      nowIso: () => "2026-12-09T15:00:00.000Z",
    });

    // Zero-config invariant: reading/checking before first write must not create config dir
    expect(vault.hasCredential("secret:default:openai")).toBe(false);
    expect(vault.listCredentialRefs()).toEqual([]);
    expect(vault.deleteCredential("secret:default:openai")).toBe(false);
    expect(existsSync(env.KVERIA_CONFIG_PATH)).toBe(false);

    const secretOne = makeDummyToken("sk", "live_vault_secret_alpha_9911");
    const secretTwo = makeDummyToken("sk", "ant_vault_secret_beta_7722");

    const metaOne = vault.storeCredential("secret:default:openai", secretOne, {
      profileId: "default",
      providerId: "openai",
      label: "Primary OpenAI",
    });
    const metaTwo = vault.storeCredential("secret:work:anthropic", secretTwo, {
      profileId: "work",
      providerId: "anthropic",
      headerName: "x-api-key",
      label: "Work Anthropic",
    });

    expect(metaOne.headerName).toBe("Authorization");
    expect(metaOne.scheme).toBe("Bearer");
    expect(metaTwo.headerName).toBe("x-api-key");
    expect(metaTwo.scheme).toBe("Raw");

    // Verify 0o600 permissions on vault file and .bak
    const fileMode = statSync(vault.vaultFilePath).mode & 0o777;
    expect(fileMode).toBe(0o600);
    const bakMode = statSync(`${vault.vaultFilePath}.bak`).mode & 0o777;
    expect(bakMode).toBe(0o600);

    // Raw secret must NEVER appear on disk in plaintext
    const diskText = readFileSync(vault.vaultFilePath, "utf8");
    expect(diskText.includes(secretOne)).toBe(false);
    expect(diskText.includes(secretTwo)).toBe(false);

    // listCredentialRefs exposes ZERO secret or ciphertext fields
    const allRefs = vault.listCredentialRefs();
    expect(allRefs).toHaveLength(2);
    const serializedRefs = JSON.stringify(allRefs);
    expect(serializedRefs.includes(secretOne)).toBe(false);
    expect(serializedRefs.includes(secretTwo)).toBe(false);
    expect(serializedRefs.includes("cipherTextBase64")).toBe(false);
    expect(vault.listCredentialRefs("work")).toHaveLength(1);

    // Handle creation verifies profile isolation and omits plaintext
    const handle = vault.createCredentialHandle("secret:default:openai");
    expect(handle).toEqual({
      keyRef: "secret:default:openai",
      profileId: "default",
      headerName: "Authorization",
    });
    expect(() =>
      vault.createCredentialHandle("secret:default:openai", {
        profileId: "work",
      }),
    ).toThrow(CredentialVaultError);

    expect(vault.hasCredential("secret:default:openai")).toBe(true);
    expect(vault.deleteCredential("secret:default:openai")).toBe(true);
    expect(vault.hasCredential("secret:default:openai")).toBe(false);
    expect(vault.deleteCredential("secret:default:openai")).toBe(false);
  });

  test("fails closed when safeStorage is missing or unavailable and never leaks secrets in errors", () => {
    const dir = makeTempDir();
    const env = makeIsolatedEnv(dir);
    const secret = makeDummyToken("sk", "never_leak_this_secret_value_12345");

    const noAdapterVault = createCredentialVault({ env });
    expect(noAdapterVault.isEncryptionAvailable()).toBe(false);
    expect(() =>
      noAdapterVault.storeCredential("secret:default:test", secret),
    ).toThrow(CredentialVaultError);
    expect(existsSync(noAdapterVault.vaultFilePath)).toBe(false);

    const lockedAdapter: SafeStorageAdapter = {
      isEncryptionAvailable: () => false,
      encryptString: () => {
        throw new Error("should not be called");
      },
      decryptString: () => {
        throw new Error("should not be called");
      },
    };

    const lockedVault = createCredentialVault({
      env,
      safeStorage: lockedAdapter,
    });
    try {
      lockedVault.storeCredential("secret:default:test", secret);
      expect.unreachable("Expected SAFE_STORAGE_UNAVAILABLE error");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(CredentialVaultError);
      expect((error as CredentialVaultError).code).toBe(
        "SAFE_STORAGE_UNAVAILABLE",
      );
      expect((error as Error).message.includes(secret)).toBe(false);
    }

    // Invalid secrets (empty or CRLF) fail closed without exposing content
    const keyring = createTestKeyringAdapter();
    const activeVault = createCredentialVault({ env, safeStorage: keyring });
    const badSecret = `${secret}\r\nX-Injected: true`;
    try {
      activeVault.storeCredential("secret:default:bad", badSecret);
      expect.unreachable("Expected INVALID_SECRET error");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(CredentialVaultError);
      expect((error as CredentialVaultError).code).toBe("INVALID_SECRET");
      expect((error as Error).message.includes(secret)).toBe(false);
    }
  });

  test("rejects corrupted or prototype-polluted vault files", () => {
    const dir = makeTempDir();
    const vaultFilePath = join(dir, "corrupt.vault.json");
    writeFileSync(
      vaultFilePath,
      '{"schemaVersion":1,"entries":{"__proto__":{"keyRef":"x"}}}',
      "utf8",
    );

    const vault = createCredentialVault({
      vaultFilePath,
      safeStorage: createTestKeyringAdapter(),
    });
    expect(() => vault.listCredentialRefs()).toThrow(CredentialVaultError);
  });
});

describe("K-10 Safe Logging & Redaction", () => {
  test("scrubs Bearer tokens, x-api-key, proxy userinfo, known vault secrets, and payload bodies", () => {
    const knownSecret = "kv-ultra-secret-token-987654";
    const apiToken = makeDummyToken("sk", "proj_abcdef1234567890");
    const proxySecret = "p@ssword!42";
    const rawLog = [
      `Authorization: Bearer ${knownSecret}`,
      `x-api-key: ${apiToken}`,
      `Proxy: http://corpuser:${proxySecret}@proxy.corp.local:8080`,
      `Encoded: ${encodeURIComponent(knownSecret)}`,
      `Payload: {"prompt":"Confidential user note about merger","body":"Secret document text"}`,
    ].join(" | ");

    const redacted = redactSecretsForLog(rawLog, [knownSecret]);
    expect(redacted.includes(knownSecret)).toBe(false);
    expect(redacted.includes(encodeURIComponent(knownSecret))).toBe(false);
    expect(redacted.includes(apiToken)).toBe(false);
    expect(redacted.includes(proxySecret)).toBe(false);
    expect(redacted.includes("Confidential user note")).toBe(false);
    expect(redacted.includes("Secret document text")).toBe(false);
    expect(redacted).toContain("http://[REDACTED]@proxy.corp.local:8080");
    expect(redacted).toContain("[REDACTED]");

    const records: K10SafeLogRecord[] = [];
    const logger = createK10SafeLogger({
      sink: (entry) => records.push(entry),
      nowIso: () => "2026-12-09T15:05:00.000Z",
      getKnownSecrets: () => [knownSecret],
    });

    logger.info("provider.request", {
      correlationId: "corr-123",
      headers: {
        Authorization: `Bearer ${knownSecret}`,
        "x-api-key": apiToken,
        "Content-Type": "application/json",
      },
      body: "Sensitive markdown file contents",
      prompt: "Summarize private ledger",
      status: 200,
    });

    const sanitizedMeta = redactMetadataForLog(
      {
        messages: [{ role: "user", content: "Private text" }],
        tokenCount: 42,
      },
      [knownSecret],
    );
    expect(sanitizedMeta.messages).toBe("[REDACTED]");
    expect(sanitizedMeta.tokenCount).toBe(42);

    expect(records).toHaveLength(1);
    const dumped = JSON.stringify(records[0]);
    expect(dumped.includes(knownSecret)).toBe(false);
    expect(dumped.includes(apiToken)).toBe(false);
    expect(dumped.includes("Sensitive markdown file contents")).toBe(false);
    expect(dumped.includes("Summarize private ledger")).toBe(false);
    expect(records[0]?.correlationId).toBe("corr-123");
    expect(records[0]?.metadata.status).toBe(200);
  });
});

describe("Enterprise TLS CA Validation & Proxy / noProxy Policy", () => {
  test("validates inline and file-backed PEM CA bundles and rejects malformed or missing files", () => {
    const dir = makeTempDir();
    const validPem = generateTestCaPem("Kveria Root CA");
    const caBundlePath = join(dir, "corp-ca.pem");
    writeFileSync(caBundlePath, `# Corporate PKI\n${validPem}`, "utf8");

    const validated = validateAndLoadCaPemBundle({
      caPem: validPem,
      caBundlePaths: [caBundlePath],
    });
    expect(validated.rejectUnauthorized).toBe(true);
    expect(validated.ca).toHaveLength(2);

    // Default rejectUnauthorized must always be true
    expect(validateAndLoadCaPemBundle().rejectUnauthorized).toBe(true);

    // Missing CA bundle file fails closed
    expect(() =>
      validateAndLoadCaPemBundle({
        caBundlePaths: [join(dir, "missing-ca.pem")],
      }),
    ).toThrow(ScopedFetchError);

    // Malformed / unclosed PEM fails closed
    expect(() =>
      validateAndLoadCaPemBundle({
        caPem:
          "-----BEGIN CERTIFICATE-----\nnot-valid-der\n-----END CERTIFICATE-----",
      }),
    ).toThrow(ScopedFetchError);
    expect(() =>
      validateAndLoadCaPemBundle({
        caPem: "-----BEGIN CERTIFICATE-----\nAAAA",
      }),
    ).toThrow(ScopedFetchError);

    // Disabling TLS verification fails closed
    expect(() =>
      validateAndLoadCaPemBundle({
        rejectUnauthorized: false,
      }),
    ).toThrow(ScopedFetchError);

    // Production guard blocks test keyring adapter
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(() => createTestKeyringAdapter()).toThrow(CredentialVaultError);
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  test("routes HTTP, HTTPS, SOCKS proxies and evaluates noProxy CIDR/host/suffix rules", () => {
    const proxyPolicy = {
      httpProxy: "http://puser:ppass@http-proxy.corp.local:8080",
      httpsProxy: "https://puser:ppass@https-proxy.corp.local:8443",
      socksProxy: "socks5://suser:spass@socks.corp.local:1080",
      noProxy: [
        "localhost",
        "127.0.0.1:11434",
        ".intranet.local",
        "*.internal.corp",
        "10.20.0.0/16",
      ],
    };

    const httpsRoute = resolveProxyForUrl(
      new URL("https://api.openai.com/v1/responses"),
      proxyPolicy,
    );
    expect(httpsRoute.bypassed).toBe(false);
    expect(httpsRoute.protocol).toBe("https:");
    expect(httpsRoute.redactedProxyUrl).toBe(
      "https://[REDACTED]@https-proxy.corp.local:8443/",
    );

    const httpRoute = resolveProxyForUrl(
      new URL("http://external.example.org:8080/data"),
      proxyPolicy,
    );
    expect(httpRoute.bypassed).toBe(false);
    expect(httpRoute.protocol).toBe("http:");

    // SOCKS fallback when only socksProxy is set
    const socksRoute = resolveProxyForUrl(
      new URL("https://api.openai.com/v1/chat"),
      { socksProxy: "socks5h://suser:spass@10.0.0.2:1080" },
    );
    expect(socksRoute.bypassed).toBe(false);
    expect(socksRoute.protocol).toBe("socks5h:");
    expect(socksRoute.redactedProxyUrl).toBe(
      "socks5h://[REDACTED]@10.0.0.2:1080",
    );

    // noProxy bypass checks
    expect(
      resolveProxyForUrl(
        new URL("http://127.0.0.1:11434/api/tags"),
        proxyPolicy,
      ).bypassed,
    ).toBe(true);
    expect(
      resolveProxyForUrl(new URL("https://llm.intranet.local/v1"), proxyPolicy)
        .bypassed,
    ).toBe(true);
    expect(
      resolveProxyForUrl(new URL("https://ai.internal.corp/v1"), proxyPolicy)
        .bypassed,
    ).toBe(true);
    expect(
      resolveProxyForUrl(new URL("https://10.20.4.5/v1"), proxyPolicy).bypassed,
    ).toBe(true);
    expect(
      resolveProxyForUrl(new URL("https://10.21.4.5/v1"), proxyPolicy).bypassed,
    ).toBe(false);

    // Invalid proxy URL fails closed without leaking credentials
    expect(() =>
      resolveProxyForUrl(new URL("https://api.openai.com/v1"), {
        httpsProxy: "ftp://bad-proxy.local:21",
      }),
    ).toThrow(ScopedFetchError);
  });
});

describe("createHostScopedFetch Pre-Secret SSRF Protection & Real Local HTTP Integration", () => {
  test("NEVER calls decryptString when SSRF, networkAllow, scheme, DNS-rebinding, or airGapped rejects URL", async () => {
    const dir = makeTempDir();
    const env = makeIsolatedEnv(dir);
    const innerKeyring = createTestKeyringAdapter();
    let decryptCalls = 0;

    const spiedAdapter: SafeStorageAdapter = {
      isEncryptionAvailable: () => innerKeyring.isEncryptionAvailable(),
      encryptString: (plain) => innerKeyring.encryptString(plain),
      decryptString: (buf) => {
        decryptCalls += 1;
        return innerKeyring.decryptString(buf);
      },
    };

    const vault = createCredentialVault({ env, safeStorage: spiedAdapter });
    const secret = makeDummyToken("sk", "pre_secret_ssrf_guard_998877");
    vault.storeCredential("secret:default:provider", secret);
    const creds = vault.createCredentialHandle("secret:default:provider");

    let transportCalls = 0;
    const logs: K10SafeLogRecord[] = [];
    const logger = createK10SafeLogger({
      sink: (rec) => logs.push(rec),
      getKnownSecrets: () => [secret],
    });

    const dnsRebindMap = new Map<string, readonly string[]>([
      ["rebind.example.com", ["169.254.169.254"]],
      ["rebind-mapped-meta.example.com", ["::ffff:a9fe:a9fe"]],
      ["rebind-mapped-loop.example.com", ["::ffff:7f00:1"]],
      ["rebind-compat-loop.example.com", ["0:0:0:0:0:ffff:169.254.169.254"]],
      ["rebind-zero-loop.example.com", ["0000::1"]],
      ["rebind-linklocal-fe90.example.com", ["fe90::1"]],
    ]);

    const scopedFetch = createHostScopedFetch({
      vault,
      networkAllow: [
        "api.example.com",
        "rebind.example.com",
        "rebind-mapped-meta.example.com",
        "rebind-mapped-loop.example.com",
        "rebind-compat-loop.example.com",
        "rebind-zero-loop.example.com",
        "rebind-linklocal-fe90.example.com",
      ],
      logger,
      dnsLookup: (hostname) =>
        Promise.resolve(dnsRebindMap.get(hostname) ?? ["93.184.216.34"]),
      transport: () => {
        transportCalls += 1;
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
    });

    const blockedUrls = [
      "http://127.0.0.1:8080/admin",
      "http://[::ffff:127.0.0.1]:8080/admin",
      "http://169.254.169.254/latest/meta-data",
      "https://[::ffff:169.254.169.254]/latest/meta-data",
      "http://[::1]:8080/internal",
      "https://[fe90::1]/internal",
      "https://evil.attacker.example/steal",
      "http://api.example.com/v1/chat", // non-loopback plaintext HTTP rejected
      "https://user:pass@api.example.com/v1/chat", // embedded userinfo
      "file:///etc/passwd",
      "https://rebind.example.com/v1/chat", // DNS rebinding to metadata IP
      "https://rebind-mapped-meta.example.com/v1/chat",
      "https://rebind-mapped-loop.example.com/v1/chat",
      "https://rebind-compat-loop.example.com/v1/chat",
      "https://rebind-zero-loop.example.com/v1/chat",
      "https://rebind-linklocal-fe90.example.com/v1/chat",
    ];

    for (const badUrl of blockedUrls) {
      await expectPluginHostRejection(scopedFetch(creds, badUrl));
    }

    expect(decryptCalls).toBe(0);
    expect(transportCalls).toBe(0);

    // airGapped mode blocks non-loopback allowlisted hosts BEFORE decryptString
    const airGappedFetch = createHostScopedFetch({
      vault,
      networkAllow: ["api.example.com", "127.0.0.1:11434"],
      policy: { airGapped: true },
      transport: () => {
        transportCalls += 1;
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
    });

    await expectPluginHostRejection(
      airGappedFetch(creds, "https://api.example.com/v1/chat"),
    );
    expect(decryptCalls).toBe(0);
    expect(transportCalls).toBe(0);

    // Explicitly allowlisted loopback succeeds in airGapped mode
    const localOk = await airGappedFetch(
      creds,
      "http://127.0.0.1:11434/api/tags",
    );
    expect(localOk.status).toBe(200);
    expect(decryptCalls).toBe(1);
    expect(transportCalls).toBe(1);

    // Logs must never contain plaintext secret
    expect(JSON.stringify(logs).includes(secret)).toBe(false);
  });

  test("forwards validated CA and proxy config to transport and scrubs secrets from transport errors", async () => {
    const dir = makeTempDir();
    const env = makeIsolatedEnv(dir);
    const vault = createCredentialVault({
      env,
      safeStorage: createTestKeyringAdapter(),
    });
    const secret = makeDummyToken("sk", "enterprise_tls_proxy_secret_5544");
    vault.storeCredential("secret:default:corp", secret);
    const creds = vault.createCredentialHandle("secret:default:corp");

    const validPem = generateTestCaPem("Corp Proxy CA");
    const logs: K10SafeLogRecord[] = [];
    let capturedInit: ScopedFetchTransportInit | undefined;

    const scopedFetch = createHostScopedFetch({
      vault,
      networkAllow: ["llm.corp.example"],
      policy: {
        tls: { caPem: validPem },
        proxy: {
          httpsProxy: "https://proxyuser:proxypass@proxy.corp.local:8443",
        },
      },
      logger: createK10SafeLogger({
        sink: (r) => logs.push(r),
        getKnownSecrets: () => [secret],
      }),
      transport: (_url, init) => {
        capturedInit = init;
        return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      },
    });

    const okRes = await scopedFetch(creds, "https://llm.corp.example/v1/chat", {
      method: "POST",
      headers: {
        Authorization: "Bearer spoofed-by-plugin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt: "Private document text" }),
    });

    expect(okRes.status).toBe(200);
    expect(capturedInit?.headers.get("authorization")).toBe(`Bearer ${secret}`);
    expect(capturedInit?.tls.rejectUnauthorized).toBe(true);
    expect(capturedInit?.tls.ca).toEqual([validPem.trim()]);
    expect(capturedInit?.proxyRoute.protocol).toBe("https:");
    expect(capturedInit?.proxyRoute.redactedProxyUrl).toBe(
      "https://[REDACTED]@proxy.corp.local:8443/",
    );

    // Verify K-10 logs have zero secrets, zero proxy pass, zero prompt text
    const serialized = JSON.stringify(logs);
    expect(serialized.includes(secret)).toBe(false);
    expect(serialized.includes("proxypass")).toBe(false);
    expect(serialized.includes("Private document text")).toBe(false);

    // Transport error or custom ScopedFetchError mentioning secret must be scrubbed before rethrowing,
    // and logged URLs containing secret in non-standard path/query segments must scrub even without getKnownSecrets
    const postDecryptLogs: K10SafeLogRecord[] = [];
    const failingFetch = createHostScopedFetch({
      vault,
      networkAllow: ["llm.corp.example"],
      logger: createK10SafeLogger({ sink: (r) => postDecryptLogs.push(r) }),
      transport: (targetUrl) => {
        if (targetUrl.includes("/throw-scoped")) {
          return Promise.reject(
            new ScopedFetchError(
              "PROXY_OR_TLS_FAILED",
              `Proxy tunnel failed with key ${secret}`,
            ),
          );
        }
        return Promise.reject(
          new Error(`Upstream rejected header Authorization: Bearer ${secret}`),
        );
      },
    });

    try {
      await failingFetch(
        creds,
        `https://llm.corp.example/v1/leaked/${secret}/chat?q=${secret}`,
      );
      expect.unreachable("Expected ScopedFetchError");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ScopedFetchError);
      expect((error as ScopedFetchError).code).toBe("PROXY_OR_TLS_FAILED");
      expect((error as Error).message.includes(secret)).toBe(false);
      expect((error as Error).message).toContain("[REDACTED]");
    }
    expect(JSON.stringify(postDecryptLogs).includes(secret)).toBe(false);

    try {
      await failingFetch(creds, "https://llm.corp.example/v1/throw-scoped");
      expect.unreachable("Expected ScopedFetchError");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ScopedFetchError);
      expect((error as Error).message.includes(secret)).toBe(false);
      expect((error as Error).message).toContain("[REDACTED]");
    }
  });

  test("executes real local HTTP requests with host-injected Bearer token, blocks redirect SSRF, and strips credentials cross-origin", async () => {
    const dir = makeTempDir();
    const env = makeIsolatedEnv(dir);
    const innerKeyring = createTestKeyringAdapter();
    let decryptCalls = 0;

    const vault = createCredentialVault({
      env,
      safeStorage: {
        isEncryptionAvailable: () => innerKeyring.isEncryptionAvailable(),
        encryptString: (plain) => innerKeyring.encryptString(plain),
        decryptString: (buf) => {
          decryptCalls += 1;
          return innerKeyring.decryptString(buf);
        },
      },
    });

    const bearerSecret = makeDummyToken("sk", "local_http_server_secret_2026");
    vault.storeCredential("secret:default:local", bearerSecret);
    const creds = vault.createCredentialHandle("secret:default:local");

    let deniedServerHits = 0;
    const deniedServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        deniedServerHits += 1;
        return new Response("forbidden target", { status: 200 });
      },
    });
    activeServers.push(deniedServer);

    let crossOriginAuthSeen: string | null = "unset";
    const crossOriginServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        crossOriginAuthSeen = req.headers.get("authorization");
        return new Response(JSON.stringify({ crossOrigin: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    activeServers.push(crossOriginServer);

    const primaryServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const reqUrl = new URL(req.url);
        if (reqUrl.pathname === "/v1/echo") {
          return new Response(
            JSON.stringify({
              auth: req.headers.get("authorization"),
              ok: true,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (reqUrl.pathname === "/v1/redirect-same") {
          return new Response(null, {
            status: 302,
            headers: { location: "/v1/echo" },
          });
        }
        if (reqUrl.pathname === "/v1/redirect-cross") {
          return new Response(null, {
            status: 302,
            headers: {
              location: `http://127.0.0.1:${crossOriginServer.port}/public`,
            },
          });
        }
        if (reqUrl.pathname === "/v1/redirect-ssrf-meta") {
          return new Response(null, {
            status: 302,
            headers: {
              location: "http://169.254.169.254/latest/meta-data",
            },
          });
        }
        if (reqUrl.pathname === "/v1/redirect-ssrf-denied-port") {
          return new Response(null, {
            status: 302,
            headers: {
              location: `http://127.0.0.1:${deniedServer.port}/admin`,
            },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    activeServers.push(primaryServer);

    const logs: K10SafeLogRecord[] = [];
    const scopedFetch = createHostScopedFetch({
      vault,
      networkAllow: [
        `127.0.0.1:${primaryServer.port}`,
        `127.0.0.1:${crossOriginServer.port}`,
      ],
      logger: createK10SafeLogger({
        sink: (r) => logs.push(r),
        getKnownSecrets: () => [bearerSecret],
      }),
    });

    // 1. Direct allowlisted request receives host-injected Bearer token
    const directRes = await scopedFetch(
      creds,
      `http://127.0.0.1:${primaryServer.port}/v1/echo`,
    );
    expect(directRes.status).toBe(200);
    const directJson = (await directRes.json()) as {
      readonly auth: string;
      readonly ok: boolean;
    };
    expect(directJson.auth).toBe(`Bearer ${bearerSecret}`);
    expect(decryptCalls).toBe(1);

    // 2. Denied local server port is rejected BEFORE decryptString or network I/O
    await expectPluginHostRejection(
      scopedFetch(creds, `http://127.0.0.1:${deniedServer.port}/admin`),
    );
    expect(decryptCalls).toBe(1);
    expect(deniedServerHits).toBe(0);

    // 3. Same-origin redirect preserves credential header
    const sameRedirectRes = await scopedFetch(
      creds,
      `http://127.0.0.1:${primaryServer.port}/v1/redirect-same`,
    );
    expect(sameRedirectRes.status).toBe(200);
    const sameRedirectJson = (await sameRedirectRes.json()) as {
      readonly auth: string;
    };
    expect(sameRedirectJson.auth).toBe(`Bearer ${bearerSecret}`);

    // 4. Cross-origin allowlisted redirect strips Authorization header
    const crossRedirectRes = await scopedFetch(
      creds,
      `http://127.0.0.1:${primaryServer.port}/v1/redirect-cross`,
    );
    expect(crossRedirectRes.status).toBe(200);
    expect(crossOriginAuthSeen).toBeNull();

    // 5. Redirect SSRF attempts (cloud metadata & unlisted port) fail closed
    await expectPluginHostRejection(
      scopedFetch(
        creds,
        `http://127.0.0.1:${primaryServer.port}/v1/redirect-ssrf-meta`,
      ),
    );
    await expectPluginHostRejection(
      scopedFetch(
        creds,
        `http://127.0.0.1:${primaryServer.port}/v1/redirect-ssrf-denied-port`,
      ),
    );
    expect(deniedServerHits).toBe(0);

    // 6. End-to-end RemoteRuntime integration (enforces redirect: "error")
    const manifest: PluginHostManifest = {
      id: "org.kveria.local-provider",
      name: "Local Provider",
      version: "0.0.1",
      kind: "provider",
      runtime: "remote",
      entryPoint: "remote://local",
      minKveriaVersion: "0.0.1",
      license: "MIT",
      capabilities: ["network:outbound"],
      networkAllow: [`127.0.0.1:${primaryServer.port}`],
    };
    const pluginConfig: RegisteredPluginConfig = {
      manifest,
      installDir: dir,
      expectedManifestSha256: "a".repeat(64),
      actualManifestSha256: "a".repeat(64),
      globalPluginsEnabled: true,
      profileGrants: { "network:outbound": "allow" },
      credentials: creds,
      fetchFor: scopedFetch,
    };

    const dispatcher = createPluginHostDispatcher();
    try {
      dispatcher.registerPlugin(pluginConfig);
      await dispatcher.startPlugin(manifest.id);
      const runtimeRes = await dispatcher.invokePlugin<{
        readonly status: number;
        readonly body: string;
      }>(manifest.id, {
        method: "chat",
        params: { url: `http://127.0.0.1:${primaryServer.port}/v1/echo` },
      });
      expect(runtimeRes.status).toBe(200);
      expect(JSON.parse(runtimeRes.body)).toEqual({
        auth: `Bearer ${bearerSecret}`,
        ok: true,
      });

      // RemoteRuntime sets redirect: "error", so redirect fails closed
      await expectPluginHostRejection(
        dispatcher.invokePlugin(manifest.id, {
          method: "chat",
          params: {
            url: `http://127.0.0.1:${primaryServer.port}/v1/redirect-same`,
          },
        }),
      );
    } finally {
      await dispatcher.disposeAll();
    }

    expect(JSON.stringify(logs).includes(bearerSecret)).toBe(false);
  });
});
