import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  computeManifestSha256,
  computeQuoteHash,
  resolveVaultStoragePaths,
  type EnvMap,
  type VaultManifest,
} from "@kveria/core";
import {
  openKvcsVaultLedger,
  openVaultDatabase,
  reconcileVault,
  type KvcsVaultLedger,
  type VaultDatabase,
} from "@kveria/storage";
import {
  assertMcpCapability,
  createKveriaMcpServer,
  executeVaultCreateNote,
  executeVaultReadSpan,
  KveriaMcpError,
  type KveriaMcpVaultAcl,
  type McpAssertionProposal,
  type McpGetEvidenceResult,
  type McpProposalDecision,
  type McpQueryClosureResult,
  type McpReadSpanResult,
  type McpVaultCreateNoteResult,
  type McpVaultFuzzyFindResult,
  type McpVaultGrepResult,
} from "@kveria/mcp";
import { CANVAS_AGENT_TOOL_NAMES } from "@kveria/canvas/core";
import { MCP_WORKFLOW_TOOL_NAMES } from "@kveria/mcp";
import {
  runCli,
  runCliAsync,
  type McpServeCheckJsonReport,
} from "../../packages/cli/src/index.ts";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js";
import { InMemoryTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";

const EXPECTED_LOCAL_MCP_TOOLS = [
  "kvcs_get_evidence",
  "kvcs_propose_assertion",
  "kvcs_query_closure",
  "vault_fuzzy_find",
  "vault_grep",
  "vault_read_span",
  ...CANVAS_AGENT_TOOL_NAMES,
  ...MCP_WORKFLOW_TOOL_NAMES,
].sort();

const REPO_ROOT = resolve(import.meta.dir, "../..");
const tempDirs: string[] = [];

function makeTempDir(prefix = "kveria-mcp-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface TestVaultFixture {
  readonly rootDir: string;
  readonly mainSourceDir: string;
  readonly privateSourceDir: string;
  readonly outsideFile: string;
  readonly manifestPath: string;
  readonly manifestSha256: string;
  readonly manifest: VaultManifest;
  readonly database: VaultDatabase;
  readonly ledger: KvcsVaultLedger;
  readonly env: EnvMap;
  readonly docMainId: string;
  readonly docMainChunkId: string;
  readonly docMainText: string;
  readonly docPrivateId: string;
}

async function createTestVaultFixture(): Promise<TestVaultFixture> {
  const rootDir = makeTempDir();
  const configDir = join(rootDir, "xdg-config");
  const dataDir = join(rootDir, "xdg-data");
  const stateDir = join(rootDir, "xdg-state");
  const cacheDir = join(rootDir, "xdg-cache");
  const vaultsDir = join(rootDir, "vaults");
  const mainSourceDir = join(rootDir, "notes-main");
  const privateSourceDir = join(rootDir, "notes-private");
  const outsideDir = join(rootDir, "outside-secret");

  mkdirSync(configDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(vaultsDir, { recursive: true });
  mkdirSync(mainSourceDir, { recursive: true });
  mkdirSync(privateSourceDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });

  const env: EnvMap = {
    KVERIA_CONFIG_PATH: configDir,
    KVERIA_DATA_PATH: dataDir,
    KVERIA_STATE_PATH: stateDir,
    KVERIA_CACHE_PATH: cacheDir,
    KVERIA_VAULT_PATH: vaultsDir,
  };

  const docMainText =
    "Helios Labs αβγ 🚀 founded by Alice in Zurich during 2026.";
  const docPrivateText = "Secret acquisition plan for Project Nebula.";
  const outsideFile = join(outsideDir, "credentials.txt");
  writeFileSync(join(mainSourceDir, "helios.md"), docMainText, "utf8");
  writeFileSync(join(mainSourceDir, ".env"), "API_KEY=secret\n", "utf8");
  writeFileSync(join(mainSourceDir, ".env.local"), "TOKEN=secret2\n", "utf8");
  writeFileSync(join(mainSourceDir, "cert.pem"), "PRIVATE KEY\n", "utf8");
  writeFileSync(join(mainSourceDir, "priv.key"), "KEY DATA\n", "utf8");
  mkdirSync(join(mainSourceDir, ".ssh"), { recursive: true });
  writeFileSync(join(mainSourceDir, ".ssh", "id_ed25519"), "SSH\n", "utf8");
  mkdirSync(join(mainSourceDir, ".git"), { recursive: true });
  writeFileSync(join(mainSourceDir, ".git", "config"), "[core]\n", "utf8");
  writeFileSync(
    join(mainSourceDir, "vault.sqlite"),
    "NOT_READABLE_SQLITE",
    "utf8",
  );
  writeFileSync(join(privateSourceDir, "nebula.md"), docPrivateText, "utf8");
  writeFileSync(outsideFile, "TOP_SECRET_OUTSIDE_DATA", "utf8");
  symlinkSync(outsideFile, join(mainSourceDir, "escape-link.md"));

  const manifest: VaultManifest = {
    schemaVersion: 1,
    id: "mcp-test-vault",
    name: "MCP Test Vault",
    createdAt: "2026-12-09T00:00:00.000Z",
    relocationHint: "prompt",
    sources: [
      {
        id: "src-main",
        label: "Main Notes",
        rootUri: mainSourceDir,
        includeGlobs: ["**/*.md"],
        excludeGlobs: ["**/.git/**", "**/.ssh/**"],
      },
      {
        id: "src-private",
        label: "Private Notes",
        rootUri: privateSourceDir,
        includeGlobs: ["**/*.md"],
        excludeGlobs: [],
      },
    ],
  };

  const manifestPath = join(vaultsDir, `${manifest.id}.vault.jsonc`);
  const serializedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(manifestPath, serializedManifest, "utf8");
  const manifestSha256 = computeManifestSha256(serializedManifest);

  const storagePaths = resolveVaultStoragePaths(manifest.id, env);
  const database = await openVaultDatabase({
    filename: storagePaths.databaseFile,
  });
  const ledger = await openKvcsVaultLedger({
    repoId: manifest.id,
    database,
  });

  reconcileVault({
    manifest,
    database,
    ledger,
  });

  const mainLocators = database.listLocatorsBySource("src-main");
  const mainDocLocator = mainLocators.find(
    (loc) => loc.relativePath === "helios.md",
  )!;
  const privateLocators = database.listLocatorsBySource("src-private");
  const privateDocLocator = privateLocators.find(
    (loc) => loc.relativePath === "nebula.md",
  )!;

  const mainChunkRow = database.adapter
    .prepare<{ chunk_id: string }>(
      "SELECT chunk_id FROM source_chunks WHERE doc_id = ? ORDER BY chunk_index ASC LIMIT 1",
    )
    .get(mainDocLocator.docId)!;

  const mainSpan = ledger.core.spanForSubstring({
    docId: mainDocLocator.docId,
    blockId: String(mainChunkRow.chunk_id),
    text: docMainText,
    needle: "Helios Labs",
  });

  const aliceSpan = ledger.core.spanForSubstring({
    docId: mainDocLocator.docId,
    blockId: String(mainChunkRow.chunk_id),
    text: docMainText,
    needle: "Alice",
  });

  const privateSpan = ledger.core.spanForSubstring({
    docId: privateDocLocator.docId,
    blockId: `${privateDocLocator.docId}#0`,
    text: docPrivateText,
    needle: "Project Nebula",
  });

  // Commit 1 (revealOrdinal=1): main-source grounded assertion + retracted assertion.
  ledger.appendCommit({
    commitId: "c-reveal-1",
    revealOrdinal: 1,
    author: "tester",
    ops: [
      {
        op_id: "op-ent-alice",
        op_kind: "ADD_ENTITY",
        scope_id: "scope:main",
        target_id: "ent:alice",
        payload: { entity_type: "person" },
        evidence: { ...aliceSpan },
      },
      {
        op_id: "op-name-alice",
        op_kind: "ADD_NAME",
        scope_id: "scope:main",
        target_id: "name:alice",
        payload: { entity_id: "ent:alice", display_text: "Alice" },
        evidence: { ...aliceSpan },
      },
      {
        op_id: "op-ent-helios",
        op_kind: "ADD_ENTITY",
        scope_id: "scope:main",
        target_id: "ent:helios",
        payload: { entity_type: "organization" },
        evidence: { ...mainSpan },
      },
      {
        op_id: "op-name-helios",
        op_kind: "ADD_NAME",
        scope_id: "scope:main",
        target_id: "name:helios",
        payload: { entity_id: "ent:helios", display_text: "Helios Labs" },
        evidence: { ...mainSpan },
      },
      {
        op_id: "op-asrt-founded",
        op_kind: "ADD_ASSERTION",
        scope_id: "scope:main",
        target_id: "asrt:founded",
        payload: {
          subject_id: "ent:alice",
          predicate: "founded",
          object_ref: "ent:helios",
          epistemic_status: "asserted",
          effective_from: "2026-01-10",
        },
        evidence: { ...mainSpan },
      },
      {
        op_id: "op-asrt-retracted",
        op_kind: "ADD_ASSERTION",
        scope_id: "scope:main",
        target_id: "asrt:retracted-claim",
        payload: {
          subject_id: "ent:alice",
          predicate: "disbanded",
          object_ref: "ent:helios",
          epistemic_status: "retracted",
        },
        evidence: { ...mainSpan },
      },
    ],
  });

  // Commit 2 (revealOrdinal=2): private-source assertion + future-horizon main assertion.
  ledger.appendCommit({
    commitId: "c-reveal-2",
    revealOrdinal: 2,
    author: "tester",
    ops: [
      {
        op_id: "op-ent-zurich",
        op_kind: "ADD_ENTITY",
        scope_id: "scope:main",
        target_id: "ent:zurich",
        payload: { entity_type: "place" },
        evidence: { ...mainSpan },
      },
      {
        op_id: "op-asrt-located",
        op_kind: "ADD_ASSERTION",
        scope_id: "scope:main",
        target_id: "asrt:located",
        payload: {
          subject_id: "ent:helios",
          predicate: "located_in",
          object_ref: "ent:zurich",
          epistemic_status: "asserted",
          effective_from: "2026-06-01",
        },
        evidence: { ...mainSpan },
      },
      {
        op_id: "op-ent-nebula",
        op_kind: "ADD_ENTITY",
        scope_id: "scope:main",
        target_id: "ent:nebula",
        payload: { entity_type: "project" },
        evidence: { ...privateSpan },
      },
      {
        op_id: "op-asrt-nebula",
        op_kind: "ADD_ASSERTION",
        scope_id: "scope:main",
        target_id: "asrt:nebula",
        payload: {
          subject_id: "ent:helios",
          predicate: "acquired",
          object_ref: "ent:nebula",
          epistemic_status: "asserted",
        },
        evidence: { ...privateSpan },
      },
    ],
  });

  return {
    rootDir,
    mainSourceDir,
    privateSourceDir,
    outsideFile,
    manifestPath,
    manifestSha256,
    manifest,
    database,
    ledger,
    env,
    docMainId: mainDocLocator.docId,
    docMainChunkId: String(mainChunkRow.chunk_id),
    docMainText,
    docPrivateId: privateDocLocator.docId,
  };
}

function makeAcl(
  fixture: TestVaultFixture,
  overrides: Partial<KveriaMcpVaultAcl> = {},
): KveriaMcpVaultAcl {
  return {
    vaultId: fixture.manifest.id,
    manifestSha256: fixture.manifestSha256,
    manifestDeclared: ["vault:read", "vault:write"],
    manifestHashVerified: true,
    globalPluginsEnabled: true,
    profileGrants: {
      "vault:read": "allow",
      "vault:write": "allow",
    },
    allowedSourceRefIds: ["src-main"],
    maxRevealOrdinal: 2,
    maxSpanBytes: 65_536,
    allowProposals: true,
    clientId: "test-acp-agent",
    ...overrides,
  };
}

function parseToolJson<T>(result: Awaited<ReturnType<Client["callTool"]>>): T {
  const content = (
    result as {
      readonly content?: readonly {
        readonly type: string;
        readonly text?: string;
      }[];
    }
  ).content;
  const first = content?.[0];
  if (first === undefined || typeof first.text !== "string") {
    throw new Error("Expected text content in MCP tool result.");
  }
  return JSON.parse(first.text) as T;
}

describe("Kveria Local MCP Server & kveria mcp serve CLI", () => {
  test("discovers all 4 tools over InMemoryTransport and executes full read/evidence/propose/span lifecycle", async () => {
    const fixture = await createTestVaultFixture();
    const stagedProposals: McpAssertionProposal[] = [];

    const mcpHandle = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
      onProposal: (proposal): McpProposalDecision => {
        stagedProposals.push(proposal);
        return {
          status: "staged",
          proposalId: proposal.proposalId,
          reason: "Queued for user confirmation",
          verifiedGroundTruth: true,
          vaultId: proposal.vaultId,
          docId: proposal.docId,
          blockId: proposal.blockId,
          charStart: proposal.charStart,
          charEnd: proposal.charEnd,
          quoteSha256: proposal.quoteSha256,
        };
      },
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({
      name: "in-memory-test-client",
      version: "0.0.1",
    });

    try {
      await Promise.all([
        mcpHandle.server.connect(serverTransport),
        client.connect(clientTransport),
      ]);

      const listed = await client.listTools();
      const toolNames = listed.tools.map((tool) => tool.name).sort();
      expect(toolNames).toEqual(EXPECTED_LOCAL_MCP_TOOLS);

      // 1. kvcs_query_closure (ACL excludes src-private doc)
      const queryRes = await client.callTool({
        name: "kvcs_query_closure",
        arguments: { question: "Helios Labs" },
      });
      expect(queryRes.isError).toBeUndefined();
      const queryPayload = parseToolJson<McpQueryClosureResult>(queryRes);
      expect(queryPayload.vaultId).toBe(fixture.manifest.id);
      expect(queryPayload.cards.length).toBeGreaterThanOrEqual(1);
      expect(
        queryPayload.cards.some((card) => card.assertionId === "asrt:founded"),
      ).toBe(true);
      expect(
        queryPayload.cards.some((card) => card.docId === fixture.docPrivateId),
      ).toBe(false);
      expect(queryPayload.rejectedAclCount).toBeGreaterThanOrEqual(1);

      // 2. kvcs_get_evidence (verifies K-5 and hides retracted assertion)
      const evidenceRes = await client.callTool({
        name: "kvcs_get_evidence",
        arguments: { docId: fixture.docMainId },
      });
      expect(evidenceRes.isError).toBeUndefined();
      const evidencePayload = parseToolJson<McpGetEvidenceResult>(evidenceRes);
      expect(
        evidencePayload.evidence.some((e) => e.assertionId === "asrt:founded"),
      ).toBe(true);
      expect(
        evidencePayload.evidence.some(
          (e) => e.assertionId === "asrt:retracted-claim",
        ),
      ).toBe(false);

      // 3. kvcs_propose_assertion (stages proposal without mutating SQLite)
      const headBefore = fixture.ledger.getHeadCommitSeq();
      const needle = "Zurich";
      const charStart = fixture.docMainText.indexOf(needle);
      const charEnd = charStart + needle.length;
      const proposeRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:alice",
          predicate: "resides_in",
          objectRef: "ent:zurich",
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
          charStart,
          charEnd,
          quote: needle,
          quoteSha256: computeQuoteHash(needle),
          rationale: "Verified from helios.md",
        },
      });
      expect(proposeRes.isError).toBeUndefined();
      const proposePayload = parseToolJson<McpProposalDecision>(proposeRes);
      expect(proposePayload.status).toBe("staged");
      expect(proposePayload.verifiedGroundTruth).toBe(true);
      expect(stagedProposals.length).toBe(1);
      expect(fixture.ledger.getHeadCommitSeq()).toBe(headBefore);

      // 4. vault_read_span
      const spanRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
        },
      });
      expect(spanRes.isError).toBeUndefined();
      const spanPayload = parseToolJson<McpReadSpanResult>(spanRes);
      expect(spanPayload.text).toBe(fixture.docMainText);
      expect(spanPayload.quoteSha256).toBe(
        computeQuoteHash(fixture.docMainText),
      );
      expect(spanPayload.charStart).toBe(0);
      expect(spanPayload.charEnd).toBe(fixture.docMainText.length);
    } finally {
      await client.close();
      await mcpHandle.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("enforces all 6 capability lattice layers and SourceRef ACL scope", async () => {
    const fixture = await createTestVaultFixture();

    try {
      // Layer 1: manifest not declared
      expect(() =>
        assertMcpCapability(
          makeAcl(fixture, { manifestDeclared: false }),
          "vault:read",
        ),
      ).toThrow(KveriaMcpError);

      // Layer 2: manifest hash mismatch
      expect(() =>
        assertMcpCapability(
          makeAcl(fixture, { manifestHashVerified: false }),
          "vault:read",
        ),
      ).toThrow(KveriaMcpError);

      // Layer 3: globalPluginsEnabled = false
      expect(() =>
        assertMcpCapability(
          makeAcl(fixture, { globalPluginsEnabled: false }),
          "vault:read",
        ),
      ).toThrow(KveriaMcpError);

      // Layer 4: profileGrantMode = prompt / deny
      let promptErr: unknown;
      try {
        assertMcpCapability(
          makeAcl(fixture, {
            profileGrants: { "vault:read": "prompt", "vault:write": "deny" },
          }),
          "vault:read",
        );
      } catch (err) {
        promptErr = err;
      }
      expect(promptErr).toBeInstanceOf(KveriaMcpError);
      expect((promptErr as KveriaMcpError).code).toBe(
        "CAPABILITY_PROMPT_REQUIRED",
      );

      // Layer 5: vault scope mismatch
      expect(() =>
        assertMcpCapability(
          makeAcl(fixture, { allowedVaultIds: ["other-vault"] }),
          "vault:read",
          undefined,
          fixture.manifest.id,
        ),
      ).toThrow(KveriaMcpError);

      // Layer 6: runtimeSandboxPassed = false
      expect(() =>
        assertMcpCapability(
          makeAcl(fixture, { runtimeSandboxPassed: false }),
          "vault:read",
        ),
      ).toThrow(KveriaMcpError);

      // Test MCP server with vault:read allowed, vault:write denied
      const readOnlyMcp = createKveriaMcpServer({
        manifest: fixture.manifest,
        vaultDir: fixture.rootDir,
        database: fixture.database,
        ledger: fixture.ledger,
        acl: makeAcl(fixture, {
          profileGrants: { "vault:read": "allow", "vault:write": "deny" },
          allowProposals: false,
          allowedSourceRefIds: ["src-main"],
        }),
        env: fixture.env,
      });

      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "acl-client", version: "0.0.1" });
      await Promise.all([readOnlyMcp.server.connect(st), client.connect(ct)]);

      try {
        const readOk = await client.callTool({
          name: "kvcs_query_closure",
          arguments: { question: "Alice" },
        });
        expect(readOk.isError).toBeUndefined();

        // Write denied
        const writeDenied = await client.callTool({
          name: "kvcs_propose_assertion",
          arguments: {
            subjectId: "ent:alice",
            predicate: "founded",
            objectRef: "ent:helios",
            docId: fixture.docMainId,
            blockId: fixture.docMainChunkId,
            charStart: 0,
            charEnd: 11,
            quote: "Helios Labs",
            quoteSha256: computeQuoteHash("Helios Labs"),
          },
        });
        expect(writeDenied.isError).toBe(true);
        const writeErr = parseToolJson<{ error: { code: string } }>(
          writeDenied,
        );
        expect(writeErr.error.code).toBe("CAPABILITY_DENIED");

        // Disallowed SourceRef on vault_read_span
        const privateSpanRes = await client.callTool({
          name: "vault_read_span",
          arguments: {
            sourceRefId: "src-private",
            relativePath: "nebula.md",
          },
        });
        expect(privateSpanRes.isError).toBe(true);
        const spanErr = parseToolJson<{ error: { code: string } }>(
          privateSpanRes,
        );
        expect(spanErr.error.code).toBe("SCOPE_FORBIDDEN");
      } finally {
        await client.close();
        await readOnlyMcp.close();
      }

      // Test MCP server with vault:read denied blocks all read tools
      const denyAllMcp = createKveriaMcpServer({
        manifest: fixture.manifest,
        vaultDir: fixture.rootDir,
        database: fixture.database,
        ledger: fixture.ledger,
        acl: makeAcl(fixture, {
          profileGrants: { "vault:read": "deny", "vault:write": "deny" },
        }),
        env: fixture.env,
      });
      const [ct2, st2] = InMemoryTransport.createLinkedPair();
      const client2 = new Client({
        name: "deny-read-client",
        version: "0.0.1",
      });
      await Promise.all([denyAllMcp.server.connect(st2), client2.connect(ct2)]);
      try {
        for (const call of [
          { name: "kvcs_query_closure", arguments: { question: "Alice" } },
          {
            name: "kvcs_get_evidence",
            arguments: { docId: fixture.docMainId },
          },
          {
            name: "vault_read_span",
            arguments: { sourceRefId: "src-main", relativePath: "helios.md" },
          },
        ]) {
          const res = await client2.callTool(call);
          expect(res.isError).toBe(true);
          expect(
            parseToolJson<{ error: { code: string } }>(res).error.code,
          ).toBe("CAPABILITY_DENIED");
        }
      } finally {
        await client2.close();
        await denyAllMcp.close();
      }
    } finally {
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("clamps maxRevealOrdinal and asOf to ACL horizon ceiling and hides future assertions", async () => {
    const fixture = await createTestVaultFixture();
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, {
        maxRevealOrdinal: 1,
        asOf: "2026-03-01",
      }),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "horizon-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      // Caller requests maxRevealOrdinal=99 and asOf=2026-12-31 -> clamped to 1 and 2026-03-01
      const queryRes = await client.callTool({
        name: "kvcs_query_closure",
        arguments: {
          question: "Helios Labs Zurich",
          maxRevealOrdinal: 99,
          asOf: "2026-12-31",
        },
      });
      expect(queryRes.isError).toBeUndefined();
      const queryPayload = parseToolJson<McpQueryClosureResult>(queryRes);
      expect(queryPayload.effectiveMaxRevealOrdinal).toBe(1);
      expect(queryPayload.effectiveAsOf).toBe("2026-03-01");
      expect(
        queryPayload.cards.some((c) => c.assertionId === "asrt:located"),
      ).toBe(false);
      expect(queryPayload.rejectedOutOfHorizonCount).toBeGreaterThanOrEqual(1);

      // Direct kvcs_get_evidence lookup on future assertion is hidden
      const futureEvRes = await client.callTool({
        name: "kvcs_get_evidence",
        arguments: {
          assertionId: "asrt:located",
          maxRevealOrdinal: 10,
        },
      });
      expect(futureEvRes.isError).toBeUndefined();
      const futureEvPayload = parseToolJson<McpGetEvidenceResult>(futureEvRes);
      expect(futureEvPayload.effectiveMaxRevealOrdinal).toBe(1);
      expect(futureEvPayload.evidence.length).toBe(0);
      expect(futureEvPayload.hiddenOutOfHorizonCount).toBe(1);
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("kvcs_propose_assertion enforces K-5 quote and SHA-256 ground truth against source_chunks", async () => {
    const fixture = await createTestVaultFixture();
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "propose-k5-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      const headBefore = fixture.ledger.getHeadCommitSeq();
      const validQuote = "Alice";
      const validStart = fixture.docMainText.indexOf(validQuote);
      const validEnd = validStart + validQuote.length;

      // Mismatched quoteSha256
      const badHashRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:alice",
          predicate: "lives_in",
          objectRef: "ent:zurich",
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
          charStart: validStart,
          charEnd: validEnd,
          quote: validQuote,
          quoteSha256: "f".repeat(64),
        },
      });
      expect(badHashRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(badHashRes).error.code,
      ).toBe("GROUNDING_FAILED");

      // Spoofed quote text with matching hash for the spoofed string (doesn't match DB slice)
      const spoofedQuote = "Mallory";
      const spoofRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:alice",
          predicate: "lives_in",
          objectRef: "ent:zurich",
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
          charStart: validStart,
          charEnd: validEnd,
          quote: spoofedQuote,
          quoteSha256: computeQuoteHash(spoofedQuote),
        },
      });
      expect(spoofRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(spoofRes).error.code,
      ).toBe("GROUNDING_FAILED");

      // Valid grounded proposal without onProposal returns staged without mutating SQLite
      const okRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:alice",
          predicate: "works_at",
          objectRef: "ent:helios",
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
          charStart: validStart,
          charEnd: validEnd,
          quote: validQuote,
          quoteSha256: computeQuoteHash(validQuote),
        },
      });
      expect(okRes.isError).toBeUndefined();
      const decision = parseToolJson<McpProposalDecision>(okRes);
      expect(decision.status).toBe("staged");
      expect(decision.verifiedGroundTruth).toBe(true);
      expect(fixture.ledger.getHeadCommitSeq()).toBe(headBefore);
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("vault_read_span handles UTF-8 boundary slicing, maxSpanBytes clamping, and blocks traversal/symlinks/sensitive files", async () => {
    const fixture = await createTestVaultFixture();
    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, { maxSpanBytes: 24 }),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "span-sec-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      // Multi-byte UTF-8 boundary slicing (never emits U+FFFD, clamps to maxSpanBytes=24)
      const slice1 = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
          byteOffset: 0,
          maxBytes: 1000,
        },
      });
      expect(slice1.isError).toBeUndefined();
      const s1 = parseToolJson<McpReadSpanResult>(slice1);
      expect(s1.byteEnd).toBeLessThanOrEqual(24);
      expect(s1.text.includes("\uFFFD")).toBe(false);
      expect(s1.text).toBe(fixture.docMainText.slice(s1.charStart, s1.charEnd));
      expect(s1.quoteSha256).toBe(computeQuoteHash(s1.text));

      // Offset mid-codepoint aligns cleanly without corrupting UTF-8
      const rocketByteOffset = Buffer.byteLength("Helios Labs αβγ ", "utf8");
      const sliceMid = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
          byteOffset: rocketByteOffset + 1,
          maxBytes: 16,
        },
      });
      expect(sliceMid.isError).toBeUndefined();
      const sMid = parseToolJson<McpReadSpanResult>(sliceMid);
      expect(sMid.text.includes("\uFFFD")).toBe(false);
      expect(sMid.text).toBe(
        fixture.docMainText.slice(sMid.charStart, sMid.charEnd),
      );

      // Traversal, absolute path, symlink escape, and sensitive file patterns must all fail closed
      const forbiddenPaths: Array<{ path: string; expectedCode: string }> = [
        {
          path: "../outside-secret/credentials.txt",
          expectedCode: "PATH_TRAVERSAL",
        },
        { path: fixture.outsideFile, expectedCode: "PATH_TRAVERSAL" },
        { path: "escape-link.md", expectedCode: "SYMLINK_ESCAPE" },
        { path: ".env", expectedCode: "SENSITIVE_PATH" },
        { path: ".env.local", expectedCode: "SENSITIVE_PATH" },
        { path: "cert.pem", expectedCode: "SENSITIVE_PATH" },
        { path: "priv.key", expectedCode: "SENSITIVE_PATH" },
        { path: ".ssh/id_ed25519", expectedCode: "SENSITIVE_PATH" },
        { path: ".git/config", expectedCode: "SENSITIVE_PATH" },
        { path: "vault.sqlite", expectedCode: "SENSITIVE_PATH" },
      ];

      for (const testCase of forbiddenPaths) {
        const res = await client.callTool({
          name: "vault_read_span",
          arguments: {
            sourceRefId: "src-main",
            relativePath: testCase.path,
          },
        });
        expect(res.isError).toBe(true);
        const err = parseToolJson<{ error: { code: string } }>(res);
        expect(err.error.code).toBe(testCase.expectedCode);
      }
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("CLI runCli rejects sync mcp invocation and runCliAsync validates --check --json and fails closed on missing vault.sqlite", async () => {
    const fixture = await createTestVaultFixture();
    // Close fixture handles before CLI opens the database
    fixture.ledger.close();
    fixture.database.close();

    // Sync runCli rejects async mcp command
    const syncRes = runCli(["mcp", "serve", "--vault", fixture.manifestPath]);
    expect(syncRes.exitCode).toBe(1);
    expect(syncRes.stderr).toContain("asynchronous");

    // --check --json succeeds on initialized vault
    const checkRes = await runCliAsync(
      [
        "mcp",
        "serve",
        "--vault",
        fixture.manifestPath,
        "--horizon",
        "1",
        "--as-of",
        "2026-06-01",
        "--read-only",
        "--source-id",
        "src-main",
        "--check",
        "--json",
      ],
      fixture.env,
    );
    expect(checkRes.exitCode).toBe(0);
    const checkReport = JSON.parse(checkRes.stdout) as McpServeCheckJsonReport;
    expect(checkReport.ok).toBe(true);
    expect(checkReport.vaultId).toBe(fixture.manifest.id);
    expect(checkReport.readOnly).toBe(true);
    expect(checkReport.allowProposals).toBe(false);
    expect(checkReport.maxRevealOrdinal).toBe(1);
    expect(checkReport.asOf).toBe("2026-06-01");
    expect(checkReport.allowedSourceRefIds).toEqual(["src-main"]);
    expect(checkReport.tools).toEqual([
      "kvcs_query_closure",
      "kvcs_get_evidence",
      "kvcs_propose_assertion",
      "vault_read_span",
      "vault_grep",
      "vault_fuzzy_find",
      ...CANVAS_AGENT_TOOL_NAMES,
      ...MCP_WORKFLOW_TOOL_NAMES,
    ]);

    // Invalid horizon or date fails closed
    const badHorizon = await runCliAsync(
      ["mcp", "serve", "--vault", fixture.manifestPath, "--horizon", "-5"],
      fixture.env,
    );
    expect(badHorizon.exitCode).toBe(1);

    const badDate = await runCliAsync(
      [
        "mcp",
        "serve",
        "--vault",
        fixture.manifestPath,
        "--as-of",
        "2026-02-30",
      ],
      fixture.env,
    );
    expect(badDate.exitCode).toBe(1);

    // Unknown --source-id fails closed
    const badSource = await runCliAsync(
      [
        "mcp",
        "serve",
        "--vault",
        fixture.manifestPath,
        "--source-id",
        "does-not-exist",
      ],
      fixture.env,
    );
    expect(badSource.exitCode).toBe(1);

    // Missing vault.sqlite must fail closed and NEVER auto-create the DB file
    const freshDataDir = join(fixture.rootDir, "fresh-xdg-data");
    const freshEnv: EnvMap = { ...fixture.env, KVERIA_DATA_PATH: freshDataDir };
    const missingDbPath = resolveVaultStoragePaths(
      fixture.manifest.id,
      freshEnv,
    ).databaseFile;
    expect(existsSync(missingDbPath)).toBe(false);

    const missingDbRes = await runCliAsync(
      ["mcp", "serve", "--vault", fixture.manifestPath, "--check", "--json"],
      freshEnv,
    );
    expect(missingDbRes.exitCode).toBe(1);
    expect(missingDbRes.stderr).toContain("VAULT_NOT_INITIALIZED");
    expect(existsSync(missingDbPath)).toBe(false);
  });

  test("live subprocess StdioClientTransport connects to kveria mcp serve --read-only and executes tools", async () => {
    const fixture = await createTestVaultFixture();
    // Release DB lock before spawning child process
    fixture.ledger.close();
    fixture.database.close();

    const childEnv: Record<string, string> = {
      ...getDefaultEnvironment(),
    };
    for (const [key, value] of Object.entries(fixture.env)) {
      if (value !== undefined) {
        childEnv[key] = value;
      }
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "packages/cli/src/index.ts",
        "mcp",
        "serve",
        "--vault",
        fixture.manifestPath,
        "--horizon",
        "1",
        "--source-id",
        "src-main",
        "--read-only",
      ],
      cwd: REPO_ROOT,
      env: childEnv,
      stderr: "pipe",
    });

    const client = new Client({
      name: "stdio-subprocess-test-client",
      version: "0.0.1",
    });

    try {
      await client.connect(transport);

      const listed = await client.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toEqual(
        EXPECTED_LOCAL_MCP_TOOLS,
      );

      const queryRes = await client.callTool({
        name: "kvcs_query_closure",
        arguments: { question: "Helios Labs", maxRevealOrdinal: 5 },
      });
      expect(queryRes.isError).toBeUndefined();
      const queryPayload = parseToolJson<McpQueryClosureResult>(queryRes);
      expect(queryPayload.effectiveMaxRevealOrdinal).toBe(1);
      expect(
        queryPayload.cards.some((c) => c.assertionId === "asrt:founded"),
      ).toBe(true);
      expect(
        queryPayload.cards.some((c) => c.assertionId === "asrt:located"),
      ).toBe(false);

      const spanRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
        },
      });
      expect(spanRes.isError).toBeUndefined();
      const spanPayload = parseToolJson<McpReadSpanResult>(spanRes);
      expect(spanPayload.text).toBe(fixture.docMainText);

      // Write tool must be denied over real stdio when --read-only is set
      const proposeRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:alice",
          predicate: "founded",
          objectRef: "ent:helios",
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
          charStart: 0,
          charEnd: 11,
          quote: "Helios Labs",
          quoteSha256: computeQuoteHash("Helios Labs"),
        },
      });
      expect(proposeRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(proposeRes).error.code,
      ).toBe("CAPABILITY_DENIED");
    } finally {
      await client.close();
    }
  });

  test("handles empty KVCS ledger gracefully without UNKNOWN_REVISION errors", async () => {
    const rootDir = makeTempDir();
    const notesDir = join(rootDir, "notes");
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(
      join(notesDir, "empty.md"),
      "Indexed text without KVCS commits yet.",
      "utf8",
    );

    const manifest: VaultManifest = {
      schemaVersion: 1,
      id: "empty-ledger-vault",
      name: "Empty Ledger Vault",
      createdAt: "2026-12-09T00:00:00.000Z",
      relocationHint: "prompt",
      sources: [
        {
          id: "src-empty",
          label: "Notes",
          rootUri: notesDir,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };

    const database = await openVaultDatabase({ filename: ":memory:" });
    const ledger = await openKvcsVaultLedger({
      repoId: manifest.id,
      database,
    });
    reconcileVault({ manifest, database, ledger });

    const mcp = createKveriaMcpServer({
      manifest,
      vaultDir: rootDir,
      database,
      ledger,
      acl: {
        vaultId: manifest.id,
        manifestSha256: computeManifestSha256(JSON.stringify(manifest)),
        globalPluginsEnabled: true,
        profileGrants: { "vault:read": "allow", "vault:write": "deny" },
        clientId: "empty-test",
      },
    });

    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "empty-client", version: "0.0.1" });
    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      const qRes = await client.callTool({
        name: "kvcs_query_closure",
        arguments: { question: "Indexed" },
      });
      expect(qRes.isError).toBeUndefined();
      const qPayload = parseToolJson<McpQueryClosureResult>(qRes);
      expect(qPayload.cards).toEqual([]);
      expect(qPayload.ftsMatchedDocIds.length).toBe(1);

      const eRes = await client.callTool({
        name: "kvcs_get_evidence",
        arguments: { assertionId: "asrt:missing" },
      });
      expect(eRes.isError).toBeUndefined();
      const ePayload = parseToolJson<McpGetEvidenceResult>(eRes);
      expect(ePayload.evidence).toEqual([]);
    } finally {
      await client.close();
      await mcp.close();
      ledger.close();
      database.close();
    }
  });

  test("kvcs_get_evidence hides retracted doc_locators and vault_read_span resolves file:// URIs and EOF offsets", async () => {
    const fixture = await createTestVaultFixture();
    const fileUriRoot = `file://${fixture.mainSourceDir}`;
    const envUriVault: VaultManifest = {
      ...fixture.manifest,
      sources: [
        {
          id: "src-main",
          label: "Main Notes",
          rootUri: fileUriRoot,
          includeGlobs: ["**/*.md"],
          excludeGlobs: [],
        },
      ],
    };

    const mcp = createKveriaMcpServer({
      manifest: envUriVault,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "retract-eof-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      // Reading at byteOffset beyond EOF returns empty slice and accurate charStart
      const eofRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
          byteOffset: 9999,
        },
      });
      expect(eofRes.isError).toBeUndefined();
      const eofPayload = parseToolJson<McpReadSpanResult>(eofRes);
      expect(eofPayload.text).toBe("");
      expect(eofPayload.charStart).toBe(fixture.docMainText.length);
      expect(eofPayload.byteStart).toBe(eofPayload.totalBytes);
      expect(eofPayload.byteEnd).toBe(eofPayload.totalBytes);

      // Retracting doc locator hides its assertions in kvcs_get_evidence
      const locator = fixture.database.getLocatorByDocId(fixture.docMainId)!;
      fixture.database.upsertLocator({
        ...locator,
        status: "retracted",
      });

      const evRes = await client.callTool({
        name: "kvcs_get_evidence",
        arguments: {
          docId: fixture.docMainId,
          blockId: fixture.docMainChunkId,
        },
      });
      expect(evRes.isError).toBeUndefined();
      const evPayload = parseToolJson<McpGetEvidenceResult>(evRes);
      expect(evPayload.evidence).toEqual([]);
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("vault_read_span streams past-EOF character counting on large sparse files within bounded memory", async () => {
    const fixture = await createTestVaultFixture();
    const sparsePath = join(fixture.mainSourceDir, "huge-sparse.bin");
    const sparseBytes = 128 * 1024 * 1024;
    writeFileSync(sparsePath, Buffer.alloc(0));
    truncateSync(sparsePath, sparseBytes);

    const originalAllocUnsafe = Buffer.allocUnsafe.bind(Buffer);
    let largestAllocation = 0;
    Buffer.allocUnsafe = ((size: number): Buffer => {
      largestAllocation = Math.max(largestAllocation, size);
      return originalAllocUnsafe(size);
    }) as typeof Buffer.allocUnsafe;

    try {
      const span = executeVaultReadSpan(
        {
          manifest: fixture.manifest,
          vaultDir: fixture.rootDir,
          database: fixture.database,
          ledger: fixture.ledger,
          acl: makeAcl(fixture),
          env: fixture.env,
        },
        {
          sourceRefId: "src-main",
          relativePath: "huge-sparse.bin",
          byteOffset: sparseBytes + 1024,
        },
      );

      expect(span.text).toBe("");
      expect(span.charStart).toBe(sparseBytes);
      expect(span.charEnd).toBe(sparseBytes);
      expect(span.byteStart).toBe(sparseBytes);
      expect(span.byteEnd).toBe(sparseBytes);
      expect(span.totalBytes).toBe(sparseBytes);
      expect(span.quoteSha256).toBe(computeQuoteHash(""));
      expect(largestAllocation).toBeGreaterThan(0);
      expect(largestAllocation).toBeLessThanOrEqual(65_536);
    } finally {
      Buffer.allocUnsafe = originalAllocUnsafe;
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("filters out-of-ACL ftsMatchedDocIds, aligns split UTF-8 codepoints without U+FFFD, and rejects FIFOs immediately", async () => {
    const fixture = await createTestVaultFixture();
    const fifoPath = join(fixture.mainSourceDir, "blocked.fifo");
    const mkfifoProc = Bun.spawnSync(["mkfifo", fifoPath]);
    expect(mkfifoProc.exitCode).toBe(0);

    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, {
        allowedSourceRefIds: ["src-main"],
        maxSpanBytes: 65_536,
      }),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "regression-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      // 1. Querying a keyword unique to out-of-ACL src-private must NOT leak ftsMatchedDocIds or cards
      expect(fixture.ledger.getHeadCommitSeq()).toBeGreaterThan(0);
      const privateKeywordRes = await client.callTool({
        name: "kvcs_query_closure",
        arguments: { question: "Nebula acquisition" },
      });
      expect(privateKeywordRes.isError).toBeUndefined();
      const privatePayload =
        parseToolJson<McpQueryClosureResult>(privateKeywordRes);
      expect(privatePayload.ftsMatchedDocIds).toEqual([]);
      expect(
        privatePayload.cards.some(
          (card) => card.docId === fixture.docPrivateId,
        ),
      ).toBe(false);
      expect(privatePayload.cards.some((card) => card.viaFtsSeed)).toBe(false);

      // 2. Splitting 4-byte emoji '🚀' at byteOffset=0 with maxBytes=21 drops incomplete trailing bytes cleanly
      const beforeRocketBytes = Buffer.byteLength("Helios Labs αβγ ", "utf8");
      expect(beforeRocketBytes).toBe(19);
      const splitEmojiRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
          byteOffset: 0,
          maxBytes: 21,
        },
      });
      expect(splitEmojiRes.isError).toBeUndefined();
      const splitEmoji = parseToolJson<McpReadSpanResult>(splitEmojiRes);
      expect(splitEmoji.text).toBe("Helios Labs αβγ ");
      expect(splitEmoji.text.includes("\uFFFD")).toBe(false);
      expect(splitEmoji.byteEnd).toBe(beforeRocketBytes);
      expect(splitEmoji.quoteSha256).toBe(computeQuoteHash("Helios Labs αβγ "));

      // Mid-codepoint offset with maxBytes=1 yields empty slice without U+FFFD
      const midOneByteRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "helios.md",
          byteOffset: beforeRocketBytes + 1,
          maxBytes: 1,
        },
      });
      expect(midOneByteRes.isError).toBeUndefined();
      const midOneByte = parseToolJson<McpReadSpanResult>(midOneByteRes);
      expect(midOneByte.text).toBe("");
      expect(midOneByte.text.includes("\uFFFD")).toBe(false);
      expect(midOneByte.charStart).toBe("Helios Labs αβγ ".length);
      expect(midOneByte.charEnd).toBe("Helios Labs αβγ ".length);

      // 3. Named pipe (FIFO) inside SourceRef must be rejected immediately without hanging
      const fifoRes = await client.callTool({
        name: "vault_read_span",
        arguments: {
          sourceRefId: "src-main",
          relativePath: "blocked.fifo",
        },
      });
      expect(fifoRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(fifoRes).error.code,
      ).toBe("INVALID_ARGUMENT");
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("vault_grep and vault_fuzzy_find enforce capability lattice, ACL SourceRef scope, and ReDoS bounds", async () => {
    const fixture = await createTestVaultFixture();
    // Write a sensitive .env inside src-main to verify exclusion
    writeFileSync(
      join(fixture.mainSourceDir, ".env"),
      "SECRET_HELIOS_KEY=do_not_expose\n",
      "utf8",
    );

    const mcp = createKveriaMcpServer({
      manifest: fixture.manifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, {
        allowedSourceRefIds: ["src-main"],
      }),
      env: fixture.env,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "grep-fuzzy-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      const toolsList = await client.listTools();
      const toolNames = toolsList.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual(EXPECTED_LOCAL_MCP_TOOLS);

      // 1. vault_grep only searches ACL-allowed src-main (never src-private or .env)
      const grepRes = await client.callTool({
        name: "vault_grep",
        arguments: {
          pattern: "Nebula",
          mode: "literal",
        },
      });
      expect(grepRes.isError).toBeUndefined();
      const grepPayload = parseToolJson<McpVaultGrepResult>(grepRes);
      expect(grepPayload.matches).toEqual([]);
      expect(grepPayload.searchedFiles).toBe(1);

      const mainRes = await client.callTool({
        name: "vault_grep",
        arguments: {
          vaultPath: fixture.manifest.id,
          pattern: "Helios",
          mode: "regex",
          caseSensitive: true,
        },
      });
      expect(mainRes.isError).toBeUndefined();
      const mainPayload = parseToolJson<McpVaultGrepResult>(mainRes);
      expect(mainPayload.matches.length).toBe(1);
      expect(
        mainPayload.matches.every((m) => m.sourceRefId === "src-main"),
      ).toBe(true);
      expect(
        mainPayload.matches.some((m) => m.relativePath.includes(".env")),
      ).toBe(false);

      // 2. ReDoS pattern rejected with INVALID_ARGUMENT
      const redosRes = await client.callTool({
        name: "vault_grep",
        arguments: {
          pattern: "(a+)+",
          mode: "regex",
        },
      });
      expect(redosRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(redosRes).error.code,
      ).toBe("INVALID_ARGUMENT");

      // 3. Out-of-ACL sourceId rejected with SCOPE_FORBIDDEN
      const forbiddenGrep = await client.callTool({
        name: "vault_grep",
        arguments: {
          pattern: "Nebula",
          sourceId: "src-private",
        },
      });
      expect(forbiddenGrep.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(forbiddenGrep).error.code,
      ).toBe("SCOPE_FORBIDDEN");

      // 4. Out-of-bound vaultPath rejected with SCOPE_FORBIDDEN
      const badVaultPath = await client.callTool({
        name: "vault_grep",
        arguments: {
          vaultPath: "/tmp/unrelated-vault",
          pattern: "Helios",
        },
      });
      expect(badVaultPath.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(badVaultPath).error.code,
      ).toBe("SCOPE_FORBIDDEN");

      // 5. vault_fuzzy_find ranks allowed files and enforces ACL
      const fuzzyRes = await client.callTool({
        name: "vault_fuzzy_find",
        arguments: {
          query: "hlmd",
        },
      });
      expect(fuzzyRes.isError).toBeUndefined();
      const fuzzyPayload = parseToolJson<McpVaultFuzzyFindResult>(fuzzyRes);
      expect(fuzzyPayload.totalCandidates).toBe(1);
      expect(fuzzyPayload.matches[0]?.relativePath).toBe("helios.md");
      expect(fuzzyPayload.matches[0]?.positions.length).toBeGreaterThan(0);

      const forbiddenFuzzy = await client.callTool({
        name: "vault_fuzzy_find",
        arguments: {
          query: "sec",
          sourceId: "src-private",
        },
      });
      expect(forbiddenFuzzy.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(forbiddenFuzzy).error.code,
      ).toBe("SCOPE_FORBIDDEN");
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });

  test("enforces SourceRef.access === 'read-only' on kvcs_propose_assertion and vault_create_note", async () => {
    const fixture = await createTestVaultFixture();
    const roManifest: VaultManifest = {
      ...fixture.manifest,
      defaultTargetSourceId: "src-main",
      sources: fixture.manifest.sources.map((src) =>
        src.id === "src-private"
          ? { ...src, access: "read-only" }
          : { ...src, access: "read-write" },
      ),
    };
    const roPrivateLocator = fixture.database
      .listLocatorsBySource("src-private")
      .find((loc) => loc.status === "active");
    expect(roPrivateLocator).toBeDefined();
    const roChunk = fixture.database.adapter
      .prepare<{ chunk_id: string; content: string }>(
        "SELECT chunk_id, content FROM source_chunks WHERE doc_id = ? LIMIT 1",
      )
      .get(roPrivateLocator!.docId);
    expect(roChunk).toBeDefined();

    const mcp = createKveriaMcpServer({
      manifest: roManifest,
      vaultDir: fixture.rootDir,
      database: fixture.database,
      ledger: fixture.ledger,
      acl: makeAcl(fixture, {
        allowedSourceRefIds: ["src-main", "src-private"],
      }),
      env: fixture.env,
      enableFileWriteTools: true,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "ro-write-client", version: "0.0.1" });

    try {
      await Promise.all([mcp.server.connect(st), client.connect(ct)]);

      // 1. kvcs_propose_assertion against read-only SourceRef fails closed with SOURCE_READ_ONLY.
      const roQuote = roChunk!.content.slice(0, 6);
      const roProposeRes = await client.callTool({
        name: "kvcs_propose_assertion",
        arguments: {
          subjectId: "ent:nebula",
          predicate: "described_in",
          objectRef: "ent:doc",
          docId: roPrivateLocator!.docId,
          blockId: roChunk!.chunk_id,
          charStart: 0,
          charEnd: 6,
          quote: roQuote,
          quoteSha256: computeQuoteHash(roQuote),
        },
      });
      expect(roProposeRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(roProposeRes).error.code,
      ).toBe("SOURCE_READ_ONLY");

      // 2. vault_create_note targeting read-only SourceRef explicitly fails closed with SOURCE_READ_ONLY.
      const roCreateRes = await client.callTool({
        name: "vault_create_note",
        arguments: {
          sourceRefId: "src-private",
          fileName: "forbidden",
        },
      });
      expect(roCreateRes.isError).toBe(true);
      expect(
        parseToolJson<{ error: { code: string } }>(roCreateRes).error.code,
      ).toBe("SOURCE_READ_ONLY");

      // 3. Context-first activeSourceRefId on read-only SourceRef falls back cleanly to defaultTargetSourceId.
      const fallbackCreateRes = await client.callTool({
        name: "vault_create_note",
        arguments: {
          activeSourceRefId: "src-private",
          fileName: "agent-summary.excalidraw",
          genericFile: true,
          content: "{}",
        },
      });
      expect(fallbackCreateRes.isError).toBeUndefined();
      const created =
        parseToolJson<McpVaultCreateNoteResult>(fallbackCreateRes);
      expect(created.sourceRefId).toBe("src-main");
      expect(created.fellBackToDefault).toBe(true);
      expect(created.relativePath).toBe("agent-summary.excalidraw");
      expect(created.hiddenByGlob).toBe(true);
      expect(created.globWarning).toContain("includeGlobs");

      // 4. executeVaultCreateNote also enforces ACL allowedSourceRefIds even on fallback.
      expect(() =>
        executeVaultCreateNote(
          {
            manifest: roManifest,
            vaultDir: fixture.rootDir,
            database: fixture.database,
            ledger: fixture.ledger,
            acl: makeAcl(fixture, { allowedSourceRefIds: ["src-private"] }),
            env: fixture.env,
          },
          {
            activeSourceRefId: "src-private",
            fileName: "blocked-by-acl",
          },
        ),
      ).toThrow(KveriaMcpError);
    } finally {
      await client.close();
      await mcp.close();
      fixture.ledger.close();
      fixture.database.close();
    }
  });
});
