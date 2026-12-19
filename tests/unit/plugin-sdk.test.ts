import { describe, expect, test } from "bun:test";
import {
  ALL_CAPABILITY_NAMES,
  capabilitiesToBitmask,
  DEFAULT_PLUGIN_RUNTIME,
  hasCapabilityFlag,
  KveriaCustomProvider,
  PluginCapabilityFlags,
  type PluginManifest,
  type ProviderCompleteRequest,
  type ProviderCompleteResponse,
  type ProviderEmbedRequest,
  type ProviderHealthStatus,
  resolvePluginContributes,
  resolvePluginRuntime,
  SUPPORTED_PLUGIN_PLATFORMS,
  SUPPORTED_PLUGIN_RUNTIMES,
  validatePluginManifest,
} from "@kveria/plugin-sdk";

function makeBaseManifest(
  overrides: Partial<PluginManifest> = {},
): PluginManifest {
  return {
    id: "org.kveria.sample-plugin",
    name: "Sample Plugin",
    version: "0.1.0",
    kind: "ingestor",
    entryPoint: "dist/index.js",
    minKveriaVersion: "0.0.1",
    license: "Apache-2.0",
    capabilities: ["vault:read"],
    ...overrides,
  };
}

describe("@kveria/plugin-sdk capabilities and manifest validation", () => {
  test("round-trips ALL_CAPABILITY_NAMES including PROCESS_SPAWN through bitmask helpers", () => {
    expect(ALL_CAPABILITY_NAMES).toEqual([
      "vault:read",
      "vault:write",
      "llm:complete",
      "llm:embed",
      "network:outbound",
      "pty:spawn",
      "ui:panel",
      "ui:theme",
      "process:spawn",
    ]);
    expect(PluginCapabilityFlags.UI_THEME).toBe(1 << 7);
    expect(PluginCapabilityFlags.PROCESS_SPAWN).toBe(1 << 8);

    const fullMask = capabilitiesToBitmask(ALL_CAPABILITY_NAMES);
    expect(fullMask).toBe((1 << 9) - 1);
    expect(
      hasCapabilityFlag(fullMask, PluginCapabilityFlags.PROCESS_SPAWN),
    ).toBe(true);

    const singleMask = capabilitiesToBitmask(["process:spawn"]);
    expect(singleMask).toBe(PluginCapabilityFlags.PROCESS_SPAWN);
    expect(
      hasCapabilityFlag(singleMask, PluginCapabilityFlags.PROCESS_SPAWN),
    ).toBe(true);
    expect(hasCapabilityFlag(singleMask, PluginCapabilityFlags.PTY_SPAWN)).toBe(
      false,
    );
  });

  test("resolves default runtime and validates all 4 supported runtimes", () => {
    expect(DEFAULT_PLUGIN_RUNTIME).toBe("js-utility");
    expect(SUPPORTED_PLUGIN_RUNTIMES).toEqual([
      "js-utility",
      "wasm",
      "sidecar",
      "remote",
    ]);
    expect(resolvePluginRuntime({})).toBe("js-utility");
    expect(resolvePluginRuntime({ runtime: "wasm" })).toBe("wasm");

    expect(
      validatePluginManifest(makeBaseManifest({ runtime: "js-utility" })).valid,
    ).toBe(true);
    expect(
      validatePluginManifest(
        makeBaseManifest({ runtime: "wasm", entryPoint: "dist/plugin.wasm" }),
      ).valid,
    ).toBe(true);
    expect(
      validatePluginManifest(
        makeBaseManifest({
          runtime: "sidecar",
          capabilities: ["vault:read", "process:spawn"],
        }),
      ).valid,
    ).toBe(true);
    expect(
      validatePluginManifest(
        makeBaseManifest({
          runtime: "remote",
          kind: "provider",
          capabilities: ["llm:complete", "network:outbound"],
          networkAllow: ["api.openai.com"],
        }),
      ).valid,
    ).toBe(true);

    const invalidRuntime = validatePluginManifest(
      makeBaseManifest({
        runtime: "docker" as unknown as PluginManifest["runtime"],
      }),
    );
    expect(invalidRuntime.valid).toBe(false);
    expect(invalidRuntime.errors.some((err) => err.includes("docker"))).toBe(
      true,
    );
  });

  test("enforces bidirectional sidecar <-> process:spawn invariant", () => {
    const missingCap = validatePluginManifest(
      makeBaseManifest({
        runtime: "sidecar",
        capabilities: ["vault:read"],
      }),
    );
    expect(missingCap.valid).toBe(false);
    expect(missingCap.errors.some((err) => err.includes("process:spawn"))).toBe(
      true,
    );

    for (const nonSidecarRuntime of ["js-utility", "wasm", "remote"] as const) {
      const report = validatePluginManifest(
        makeBaseManifest({
          runtime: nonSidecarRuntime,
          capabilities:
            nonSidecarRuntime === "remote"
              ? ["network:outbound", "process:spawn"]
              : ["process:spawn"],
          networkAllow:
            nonSidecarRuntime === "remote" ? ["api.openai.com"] : undefined,
        }),
      );
      expect(report.valid).toBe(false);
      expect(report.errors.some((err) => err.includes("process:spawn"))).toBe(
        true,
      );
    }
  });

  test("enforces remote <-> network:outbound + non-empty networkAllow invariant", () => {
    const missingCap = validatePluginManifest(
      makeBaseManifest({
        runtime: "remote",
        capabilities: ["llm:complete"],
        networkAllow: ["api.openai.com"],
      }),
    );
    expect(missingCap.valid).toBe(false);

    const missingAllow = validatePluginManifest(
      makeBaseManifest({
        runtime: "remote",
        capabilities: ["network:outbound"],
      }),
    );
    expect(missingAllow.valid).toBe(false);

    const emptyAllow = validatePluginManifest(
      makeBaseManifest({
        runtime: "remote",
        capabilities: ["network:outbound"],
        networkAllow: [],
      }),
    );
    expect(emptyAllow.valid).toBe(false);
  });

  test("validates platform targets and rejects unknown or duplicate platforms", () => {
    expect(
      validatePluginManifest(
        makeBaseManifest({ platforms: [...SUPPORTED_PLUGIN_PLATFORMS] }),
      ).valid,
    ).toBe(true);

    const unknownPlatform = validatePluginManifest(
      makeBaseManifest({ platforms: ["linux-x64", "freebsd-x64"] }),
    );
    expect(unknownPlatform.valid).toBe(false);
    expect(
      unknownPlatform.errors.some((err) => err.includes("freebsd-x64")),
    ).toBe(true);

    const duplicatePlatform = validatePluginManifest(
      makeBaseManifest({ platforms: ["darwin-arm64", "darwin-arm64"] }),
    );
    expect(duplicatePlatform.valid).toBe(false);
    expect(
      duplicatePlatform.errors.some((err) => err.includes("Duplicate")),
    ).toBe(true);
  });

  test("accepts PROPRIETARY and valid SPDX expressions while rejecting malformed licenses", () => {
    for (const validLicense of [
      "PROPRIETARY",
      "MIT",
      "Apache-2.0 OR MIT",
      "(Apache-2.0 OR MIT) AND BSD-3-Clause",
      "GPL-2.0-only WITH Classpath-exception-2.0",
      "GPL-3.0+",
    ]) {
      expect(
        validatePluginManifest(makeBaseManifest({ license: validLicense }))
          .valid,
      ).toBe(true);
    }

    for (const invalidLicense of [
      "",
      "   ",
      "()",
      "( )",
      "(MIT",
      "MIT)",
      "MIT AND",
      "AND MIT",
      "MIT Apache-2.0",
      "MIT; rm -rf /",
      "MIT\nApache-2.0",
    ]) {
      const report = validatePluginManifest(
        makeBaseManifest({ license: invalidLicense }),
      );
      expect(report.valid).toBe(false);
    }
  });

  test("validates networkAllow entries and rejects unsafe, malformed, or duplicate rules", () => {
    const validAllow = validatePluginManifest(
      makeBaseManifest({
        runtime: "remote",
        capabilities: ["network:outbound"],
        networkAllow: [
          "api.openai.com",
          "*.corp.internal:8443",
          "10.0.0.0/8",
          "127.0.0.1:11434",
          "localhost:8080",
          "localhost",
        ],
      }),
    );
    expect(validAllow.valid).toBe(true);

    for (const badEntry of [
      "",
      "   ",
      "*",
      "*.com",
      "*.*.example.com",
      "https://api.example.com",
      "api.example.com/v1",
      "10.0.0.1/99",
      "999.0.0.1",
      "api.openai.com:0",
      "api.openai.com:70000",
      "api.openai.com /v1",
    ]) {
      const report = validatePluginManifest(
        makeBaseManifest({
          runtime: "remote",
          capabilities: ["network:outbound"],
          networkAllow: [badEntry],
        }),
      );
      expect(report.valid).toBe(false);
    }

    const withoutCapability = validatePluginManifest(
      makeBaseManifest({
        capabilities: ["vault:read"],
        networkAllow: ["api.openai.com"],
      }),
    );
    expect(withoutCapability.valid).toBe(false);

    const duplicateAllow = validatePluginManifest(
      makeBaseManifest({
        runtime: "remote",
        capabilities: ["network:outbound"],
        networkAllow: ["api.openai.com", "api.openai.com"],
      }),
    );
    expect(duplicateAllow.valid).toBe(false);
  });

  test("rejects invalid minKveriaVersion, unsafe entryPoint paths, and duplicate capabilities", () => {
    expect(
      validatePluginManifest(makeBaseManifest({ minKveriaVersion: "1.2" }))
        .valid,
    ).toBe(false);

    for (const badEntryPoint of [
      "",
      "   ",
      "/abs/index.js",
      "../escape.js",
      "dist\\index.js",
      "C:dist/index.js",
      "C:\\dist\\index.js",
    ]) {
      expect(
        validatePluginManifest(makeBaseManifest({ entryPoint: badEntryPoint }))
          .valid,
      ).toBe(false);
    }

    expect(
      validatePluginManifest(
        makeBaseManifest({ capabilities: ["vault:read", "vault:read"] }),
      ).valid,
    ).toBe(false);
  });

  test("KveriaCustomProvider strips trailing slashes from baseUrl in O(N) without ReDoS", () => {
    class TestProvider extends KveriaCustomProvider {
      readonly featureMask = 0;

      getBaseUrl(): string {
        return this.baseUrl;
      }

      complete(
        _request: ProviderCompleteRequest,
      ): Promise<ProviderCompleteResponse> {
        return Promise.reject(new Error("not implemented"));
      }

      embed(_request: ProviderEmbedRequest): Promise<readonly number[][]> {
        return Promise.reject(new Error("not implemented"));
      }

      healthCheck(_signal: AbortSignal): Promise<ProviderHealthStatus> {
        return Promise.resolve({ ok: true, latencyMs: 0, code: "OK" });
      }
    }

    const dummyContext = {
      creds: { keyRef: "test-key", profileId: "default" },
      fetchFor: () => Promise.resolve(new Response()),
    };

    const normal = new TestProvider({
      ...dummyContext,
      baseUrl: "https://api.example.com/v1///",
    });
    expect(normal.getBaseUrl()).toBe("https://api.example.com/v1");

    const noTrailing = new TestProvider({
      ...dummyContext,
      baseUrl: "https://api.example.com/v1",
    });
    expect(noTrailing.getBaseUrl()).toBe("https://api.example.com/v1");

    // Adversarial input: 50,000 '/' chars followed by 'x' (previously O(N^2) with /\/+$/).
    const adversarialUrl = `https://api.example.com/${"/".repeat(50_000)}x`;
    const startMs = performance.now();
    const adversarial = new TestProvider({
      ...dummyContext,
      baseUrl: adversarialUrl,
    });
    expect(adversarial.getBaseUrl()).toBe(adversarialUrl);
    expect(performance.now() - startMs).toBeLessThan(1000);
  });

  test("validates declarative Graph style/layout defaults and merges contributes aliases", () => {
    const valid = makeBaseManifest({
      contributes: {
        nodeStyleDefaults: {
          Evidence: {
            role: "node.evidence",
            color: "token:statusSuccess",
            size: 14,
            strokeWidth: 2,
            opacity: 0.9,
          },
          "node.tag": { color: "#ffaa00" },
        },
        layoutHints: {
          Note: { repulsion: 120, linkDistance: 60, clusterPadding: 20 },
        },
      },
      extensions: {
        nodeStyleDefaults: {
          "node.entity": { color: "rgba(10, 20, 30, 0.8)", size: 12 },
        },
        layoutHints: {
          Evidence: { collisionRadius: 14 },
        },
      },
    });
    const report = validatePluginManifest(valid);
    expect(report.valid).toBe(true);
    const merged = resolvePluginContributes(valid);
    expect(merged.nodeStyleDefaults?.Evidence?.color).toBe(
      "token:statusSuccess",
    );
    expect(merged.nodeStyleDefaults?.["node.entity"]?.color).toBe(
      "rgba(10, 20, 30, 0.8)",
    );
    expect(merged.layoutHints?.Evidence?.collisionRadius).toBe(14);

    for (const badContributes of [
      {
        nodeStyleDefaults: {
          Evidence: { color: "url(https://evil.example/style.css)" },
        },
      },
      {
        nodeStyleDefaults: {
          Evidence: { color: "javascript:alert(1)" },
        },
      },
      {
        nodeStyleDefaults: {
          "../escape": { color: "token:accent", size: 12 },
        },
      },
      {
        nodeStyleDefaults: {
          Evidence: { size: 999 },
        },
      },
      {
        nodeStyleDefaults: {
          Evidence: { role: "node.unknown" as never },
        },
      },
      {
        nodeStyleDefaults: {
          Evidence: { color: "var(--text-primary)" },
        },
      },
      {
        layoutHints: {
          Note: { linkDistance: -20 },
        },
      },
      {
        layoutHints: {
          Note: { repulsion: 999999 },
        },
      },
      {
        layoutHints: {
          "bad/path": { repulsion: 100 },
        },
      },
      {
        nodeStyleDefaults: [] as never,
      },
      {
        layoutHints: "not-an-object" as never,
      },
      {
        nodeStyleDefaults: {
          "bad key with spaces": { size: 12 },
        },
      },
    ]) {
      const bad = validatePluginManifest(
        makeBaseManifest({ contributes: badContributes as never }),
      );
      expect(bad.valid).toBe(false);
    }
  });

  test("unknown legacy manifests without graph defaults remain valid", () => {
    const legacy = makeBaseManifest({
      contributes: {
        ingestors: [
          {
            id: "legacy-ingestor",
            extensions: [".xyz"],
            mediaTypes: ["application/x-xyz"],
          },
        ],
      },
    });
    expect(validatePluginManifest(legacy).valid).toBe(true);
    expect(resolvePluginContributes(legacy).nodeStyleDefaults).toBeUndefined();
    expect(resolvePluginContributes(legacy).layoutHints).toBeUndefined();
  });
});
