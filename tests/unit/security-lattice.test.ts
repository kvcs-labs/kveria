import { describe, expect, test } from "bun:test";
import {
  computeManifestSha256,
  evaluateCapabilityAccess,
  type CapabilityAccessRequest,
  type CapabilityGrantMode,
} from "@kveria/core";
import {
  KveriaCustomProvider,
  ProviderFeatureFlags,
  type ProviderCompleteRequest,
  type ProviderCompleteResponse,
  type ProviderEmbedRequest,
  type ProviderHealthStatus,
  validatePluginManifest,
} from "@kveria/plugin-sdk";

class MockProvider extends KveriaCustomProvider {
  readonly featureMask =
    ProviderFeatureFlags.STREAMING | ProviderFeatureFlags.EMBEDDINGS;

  async complete(
    request: ProviderCompleteRequest,
  ): Promise<ProviderCompleteResponse> {
    const res = await this.fetchFor(
      this.creds,
      `${this.baseUrl}/v1/chat/completions`,
      {
        method: "POST",
        signal: request.signal,
        body: JSON.stringify({ model: request.modelId }),
      },
    );
    return {
      modelId: request.modelId,
      content: await res.text(),
      finishReason: "stop",
    };
  }

  embed(_request: ProviderEmbedRequest): Promise<readonly number[][]> {
    return Promise.resolve([[0.1, 0.2, 0.3]]);
  }

  healthCheck(_signal: AbortSignal): Promise<ProviderHealthStatus> {
    return Promise.resolve({ ok: true, latencyMs: 1, code: "OK" });
  }
}

describe("6-Layer Security Lattice & Plugin SDK", () => {
  const validManifest = JSON.stringify({
    id: "org.kveria.sample",
    version: "0.0.1",
  });
  const digest = computeManifestSha256(validManifest);

  test("enforces all 6 capability lattice layers", () => {
    expect(
      evaluateCapabilityAccess({
        pluginId: "org.kveria.sample",
        capability: "vault:read",
        manifestCapabilities: ["vault:read"],
        expectedManifestSha256: digest,
        actualManifestSha256: digest,
        globalPluginsEnabled: true,
        profileGrantMode: "allow",
        allowedVaultIds: ["vault-a"],
        activeVaultId: "vault-a",
        runtimeSandboxPassed: true,
      }),
    ).toEqual({ verdict: "allow", reasonCode: "CAPABILITY_GRANTED" });

    expect(
      evaluateCapabilityAccess({
        pluginId: "org.kveria.sample",
        capability: "vault:read",
        manifestCapabilities: ["vault:read"],
        expectedManifestSha256: digest,
        actualManifestSha256: "0".repeat(64),
        globalPluginsEnabled: true,
        profileGrantMode: "allow",
        runtimeSandboxPassed: true,
      }),
    ).toEqual({
      verdict: "deny",
      blockingLayer: "manifestHashVerified",
      reasonCode: "MANIFEST_HASH_MISMATCH",
    });

    expect(
      evaluateCapabilityAccess({
        pluginId: "org.kveria.sample",
        capability: "vault:read",
        manifestCapabilities: ["vault:read"],
        expectedManifestSha256: digest,
        actualManifestSha256: digest,
        globalPluginsEnabled: true,
        profileGrantMode: "prompt",
        runtimeSandboxPassed: true,
      }).verdict,
    ).toBe("prompt");
  });

  test("fails closed on unrecognized, missing, or malformed profileGrantMode values", () => {
    const baseRequest = {
      pluginId: "org.kveria.sample",
      capability: "vault:read",
      manifestCapabilities: ["vault:read"],
      expectedManifestSha256: digest,
      actualManifestSha256: digest,
      globalPluginsEnabled: true,
      profileGrantMode: "allow",
      allowedVaultIds: ["vault-a"],
      activeVaultId: "vault-a",
      runtimeSandboxPassed: true,
    } satisfies CapabilityAccessRequest;

    expect(
      evaluateCapabilityAccess({
        ...baseRequest,
        profileGrantMode: "deny",
      }),
    ).toEqual({
      verdict: "deny",
      blockingLayer: "profileGrantMode",
      reasonCode: "PROFILE_CAPABILITY_DENIED",
    });

    const malformedModes: readonly unknown[] = [
      "allow-all",
      "ALLOW",
      "",
      null,
      false,
      1,
      {},
      ["allow"],
    ];
    for (const profileGrantMode of malformedModes) {
      expect(
        evaluateCapabilityAccess({
          ...baseRequest,
          profileGrantMode: profileGrantMode as CapabilityGrantMode,
        }),
      ).toEqual({
        verdict: "deny",
        blockingLayer: "profileGrantMode",
        reasonCode: "PROFILE_CAPABILITY_DENIED",
      });
    }

    const { profileGrantMode: _missingMode, ...missingModeRequest } =
      baseRequest;
    expect(
      evaluateCapabilityAccess(
        missingModeRequest as unknown as CapabilityAccessRequest,
      ),
    ).toEqual({
      verdict: "deny",
      blockingLayer: "profileGrantMode",
      reasonCode: "PROFILE_CAPABILITY_DENIED",
    });
  });

  test("validates plugin manifests and routes provider calls via scoped fetchFor", async () => {
    const manifestReport = validatePluginManifest({
      id: "org.kveria.openai-compat",
      name: "OpenAI Compatible",
      version: "0.0.1",
      kind: "provider",
      entryPoint: "dist/index.js",
      minKveriaVersion: "0.0.1",
      license: "MIT",
      capabilities: ["llm:complete", "network:outbound"],
    });
    expect(manifestReport.valid).toBe(true);

    let capturedKeyRef = "";
    const provider = new MockProvider({
      baseUrl: "https://api.example.invalid/",
      creds: { keyRef: "secret:profile-default:openai", profileId: "default" },
      fetchFor: (creds) => {
        capturedKeyRef = creds.keyRef;
        return Promise.resolve(new Response("hello-evidence", { status: 200 }));
      },
    });

    expect(provider.supportsFeature(ProviderFeatureFlags.STREAMING)).toBe(true);
    expect(provider.supportsFeature(ProviderFeatureFlags.VISION)).toBe(false);

    const controller = new AbortController();
    const completion = await provider.complete({
      modelId: "test-model",
      messages: [{ role: "user", content: "hi" }],
      signal: controller.signal,
    });
    expect(capturedKeyRef).toBe("secret:profile-default:openai");
    expect(completion.content).toBe("hello-evidence");
  });
});
