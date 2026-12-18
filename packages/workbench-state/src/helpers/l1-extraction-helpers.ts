import {
  classifyL1Eligibility,
  type AgentProviderConfig,
  type LocaleId,
  type ProfileConfig,
} from "@kveria/core";
import type {
  ExcludedL1Document,
  L1ExtractionBatchPlan,
  L1ExtractionPlanDocument,
} from "@kveria/retrieval";
import {
  buildAgentProviderConfigFromPreset,
  resolveAgentProviderPresets,
  type AgentProviderPreset,
} from "./agent-chat-helpers.ts";
import type {
  ActivePluginContributionsUi,
  EvidenceCard,
  L1ExtractionScopeUi,
  VaultExplorerNode,
  VaultExtractScopeRequestUi,
} from "../types.ts";

const MICRO_USD_SCALE = 1_000_000;
const DEFAULT_MAX_OUTPUT_TOKENS_PER_DOC = 1024;
const MIN_OUTPUT_TOKENS_PER_DOC = 256;
const APPROX_BYTES_PER_TOKEN = 4;

function roundMicroUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value * MICRO_USD_SCALE) / MICRO_USD_SCALE;
}

function formatUsdAmount(value: number): string {
  const safe = roundMicroUsd(value);
  if (safe === 0) {
    return "$0.00";
  }
  if (safe < 0.0001) {
    return `$${safe.toFixed(6)}`;
  }
  if (safe < 0.1) {
    return `$${safe.toFixed(4)}`;
  }
  return `$${safe.toFixed(2)}`;
}

function isFreeLocalProviderConfig(provider: AgentProviderConfig): boolean {
  if (provider.kind !== "local" && provider.kind !== "intranet") {
    return false;
  }
  if (provider.pricing === undefined) {
    return true;
  }
  return (
    provider.pricing.inputUsdPerMillion === 0 &&
    provider.pricing.outputUsdPerMillion === 0 &&
    (provider.pricing.cachedInputUsdPerMillion ?? 0) === 0 &&
    (provider.pricing.cacheWriteInputUsdPerMillion ?? 0) === 0
  );
}

function normalizePath(value: string): string {
  const posix = value.trim().replace(/\\/g, "/");
  let start = 0;
  while (
    start + 1 < posix.length &&
    posix[start] === "." &&
    posix[start + 1] === "/"
  ) {
    start += 2;
  }
  return posix.slice(start);
}

function itemPathMatches(
  nodePath: string,
  sourceRefId: string,
  relativePath: string,
  itemPath: string,
): boolean {
  const normalizedItem = normalizePath(itemPath);
  if (normalizedItem.length === 0) {
    return false;
  }
  const normalizedNode = normalizePath(nodePath);
  if (normalizedNode === normalizedItem) {
    return true;
  }
  if (normalizedNode.endsWith(`/${normalizedItem}`)) {
    return true;
  }
  if (normalizedNode.startsWith(`${normalizedItem}/`)) {
    return true;
  }
  if (normalizedItem.includes(`/${sourceRefId}/`)) {
    return (
      normalizedItem.endsWith(`/${relativePath}`) ||
      normalizedItem.endsWith(`/${normalizePath(nodePath)}`)
    );
  }
  return false;
}

function deriveRelativePath(node: VaultExplorerNode): string {
  const clean = normalizePath(node.path);
  const marker = `/${node.sourceRefId}/`;
  const idx = clean.indexOf(marker);
  if (idx !== -1) {
    return clean.slice(idx + marker.length);
  }
  return node.name;
}

function collectScopeNodes(
  nodes: readonly VaultExplorerNode[],
  scope: L1ExtractionScopeUi,
): readonly VaultExplorerNode[] {
  const out: VaultExplorerNode[] = [];
  const visit = (list: readonly VaultExplorerNode[]): void => {
    for (const node of list) {
      if (node.kind !== "folder") {
        if (scope.kind === "vault") {
          out.push(node);
        } else if (scope.kind === "source") {
          if (
            scope.sourceRefId === undefined ||
            node.sourceRefId === scope.sourceRefId
          ) {
            out.push(node);
          }
        } else if (
          scope.kind === "folder" ||
          scope.kind === "group" ||
          scope.kind === "docs" ||
          scope.kind === "query-hits"
        ) {
          const relativePath = deriveRelativePath(node);
          let normalizedParent = scope.parentDir
            ? normalizePath(scope.parentDir)
            : null;
          if (normalizedParent !== null) {
            let end = normalizedParent.length;
            while (end > 0 && normalizedParent[end - 1] === "/") {
              end -= 1;
            }
            normalizedParent = normalizedParent.slice(0, end);
          }
          const parentDir = normalizedParent;
          const matchesScope = (scope.itemPaths ?? []).some((itemPath) =>
            itemPathMatches(
              node.path,
              node.sourceRefId,
              relativePath,
              itemPath,
            ),
          );
          const matchesParent =
            parentDir !== null &&
            (relativePath === parentDir ||
              relativePath.startsWith(`${parentDir}/`));
          const matchesDocId =
            scope.docIds !== undefined
              ? scope.docIds.includes(relativePath) ||
                scope.docIds.includes(node.id)
              : false;
          if (matchesScope || matchesParent || matchesDocId) {
            out.push(node);
          } else if (
            scope.kind === "group" &&
            scope.sourceRefId !== undefined &&
            node.sourceRefId === scope.sourceRefId &&
            scope.itemPaths === undefined &&
            scope.docIds === undefined &&
            scope.parentDir === undefined
          ) {
            out.push(node);
          }
        }
      }
      if (node.children !== undefined) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return out;
}

/**
 * Converts a UI extraction scope descriptor into the IPC scope payload.
 *
 * @param scope UI scope selected from Explorer, group, or query prompt.
 * @returns IPC scope request object, or `undefined` for an unscoped Vault plan.
 */
export function buildVaultExtractScopeRequest(
  scope: L1ExtractionScopeUi,
): VaultExtractScopeRequestUi | undefined {
  const request: {
    sourceRefId?: string;
    parentDir?: string;
    itemPaths?: readonly string[];
    docIds?: readonly string[];
  } = {};
  if (scope.sourceRefId !== undefined) {
    request.sourceRefId = scope.sourceRefId;
  }
  if (scope.parentDir !== undefined) {
    request.parentDir = scope.parentDir;
  }
  if (scope.itemPaths !== undefined && scope.itemPaths.length > 0) {
    request.itemPaths = scope.itemPaths;
  }
  if (scope.docIds !== undefined && scope.docIds.length > 0) {
    request.docIds = scope.docIds;
  }
  if (
    scope.kind === "vault" &&
    request.sourceRefId === undefined &&
    request.parentDir === undefined &&
    request.itemPaths === undefined &&
    request.docIds === undefined
  ) {
    return undefined;
  }
  return request;
}

/**
 * Resolves the active provider preset and browser-safe `AgentProviderConfig`
 * matching the Agent Chat provider selection for extraction cost estimates.
 *
 * @param profile Active user profile.
 * @param pluginContributions Active plugin LLM provider contributions.
 * @param selectedProviderId Selected provider preset ID, if customized.
 * @param airGapped Whether Air-Gapped mode is active.
 * @returns Resolved preset and provider configuration.
 */
export function resolveActiveExtractionProvider(
  profile: ProfileConfig | null,
  pluginContributions: ActivePluginContributionsUi,
  selectedProviderId: string | undefined,
  airGapped: boolean,
): {
  readonly preset: AgentProviderPreset;
  readonly provider: AgentProviderConfig;
} {
  const presets = resolveAgentProviderPresets(profile, pluginContributions);
  const preset =
    presets.find((item) => item.id === selectedProviderId) ?? presets[0]!;
  return {
    preset,
    provider: buildAgentProviderConfigFromPreset(preset, airGapped),
  };
}

/**
 * Returns whether the active provider preset/model is eligible for the opt-in
 * local-only automatic extraction toggle (never true for paid/cloud models).
 *
 * @param profile Active profile.
 * @param pluginContributions Plugin provider contributions.
 * @param selectedProviderId Selected preset identifier.
 * @param airGapped Whether Air-Gapped mode is active.
 * @returns `true` strictly for free local/intranet models.
 */
export function canAutoExtractWithActiveProvider(
  profile: ProfileConfig | null,
  pluginContributions: ActivePluginContributionsUi,
  selectedProviderId: string | undefined,
  airGapped: boolean,
): boolean {
  const { provider } = resolveActiveExtractionProvider(
    profile,
    pluginContributions,
    selectedProviderId,
    airGapped,
  );
  return isFreeLocalProviderConfig(provider);
}

/**
 * Builds a local-only approximate `L1ExtractionBatchPlan` used when no Electron
 * bridge is available (browser fallback) or while mocking UI flows. Uses the
 * same token/USD formulas as `@kveria/retrieval` without network calls.
 *
 * @param params Scope, explorer nodes, evidence cards, provider, and locale.
 * @returns Deterministic upfront plan with eligible/excluded docs and estimate.
 */
export function buildFallbackL1ExtractionPlan(params: {
  readonly scope: L1ExtractionScopeUi;
  readonly explorerNodes: readonly VaultExplorerNode[];
  readonly evidenceCards: readonly EvidenceCard[];
  readonly provider: AgentProviderConfig;
  readonly locale: LocaleId;
}): L1ExtractionBatchPlan {
  const seen = new Set<string>();
  const rawDocs: Array<{
    readonly docId: string;
    readonly sourceRefId: string;
    readonly relativePath: string;
    readonly canonicalPath: string;
    readonly byteSize: number;
    readonly mediaKind: "text" | "other";
  }> = [];

  for (const node of collectScopeNodes(params.explorerNodes, params.scope)) {
    const relativePath = deriveRelativePath(node);
    const key = `${node.sourceRefId}:${relativePath}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    rawDocs.push({
      docId: `${node.sourceRefId}:${relativePath}`,
      sourceRefId: node.sourceRefId,
      relativePath,
      canonicalPath: relativePath,
      byteSize:
        node.documentText !== undefined
          ? new TextEncoder().encode(node.documentText).length
          : 1024,
      mediaKind: node.kind === "media" ? "other" : "text",
    });
  }

  if (params.scope.docIds !== undefined) {
    for (const docId of params.scope.docIds) {
      if (seen.has(docId)) {
        continue;
      }
      seen.add(docId);
      const card = params.evidenceCards.find(
        (item) => item.sourceId === docId || item.id === docId,
      );
      const relativePath = card?.sourcePath ?? docId;
      rawDocs.push({
        docId,
        sourceRefId: card?.sourceRefId ?? "primary-notes",
        relativePath,
        canonicalPath: relativePath,
        byteSize: card !== undefined ? card.quote.length * 2 : 1024,
        mediaKind: "text",
      });
    }
  }

  const isFreeLocal = isFreeLocalProviderConfig(params.provider);
  const documents: L1ExtractionPlanDocument[] = [];
  const excludedDocuments: ExcludedL1Document[] = [];
  let totalChunks = 0;
  let totalBytes = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalMinUsd = 0;
  let totalWorstUsd = 0;

  for (const doc of rawDocs) {
    const eligibility = classifyL1Eligibility({
      relativePath: doc.relativePath,
      mediaKind: doc.mediaKind,
      chunkCount: 1,
    });
    if (!eligibility.eligible) {
      excludedDocuments.push({
        docId: doc.docId,
        sourceRefId: doc.sourceRefId,
        relativePath: doc.relativePath,
        mediaKind: doc.mediaKind,
        extension: eligibility.extension,
        reason:
          eligibility.reason === "eligible"
            ? "excluded_extension"
            : eligibility.reason,
      });
      continue;
    }
    const estimatedInputTokens =
      Math.ceil(doc.byteSize / APPROX_BYTES_PER_TOKEN) + 256;
    const estimatedOutputTokens = Math.min(
      DEFAULT_MAX_OUTPUT_TOKENS_PER_DOC,
      Math.max(
        MIN_OUTPUT_TOKENS_PER_DOC,
        Math.ceil(estimatedInputTokens * 0.4),
      ),
    );
    const inputRate = params.provider.pricing?.inputUsdPerMillion ?? 0;
    const outputRate = params.provider.pricing?.outputUsdPerMillion ?? 0;
    const minUsd = roundMicroUsd(
      (estimatedInputTokens / 1_000_000) * inputRate,
    );
    const worstUsd = roundMicroUsd(
      minUsd + (estimatedOutputTokens / 1_000_000) * outputRate,
    );
    totalChunks += 1;
    totalBytes += doc.byteSize;
    totalInputTokens += estimatedInputTokens;
    totalOutputTokens += estimatedOutputTokens;
    totalMinUsd = roundMicroUsd(totalMinUsd + minUsd);
    totalWorstUsd = roundMicroUsd(totalWorstUsd + worstUsd);
    documents.push({
      docId: doc.docId,
      sourceRefId: doc.sourceRefId,
      relativePath: doc.relativePath,
      canonicalPath: doc.canonicalPath,
      contentSha256: "0".repeat(64),
      byteSize: doc.byteSize,
      chunkCount: 1,
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedMinUsd: minUsd,
      estimatedWorstCaseUsd: worstUsd,
      reason: "unextracted",
    });
  }

  const displayBadge = isFreeLocal
    ? "$0 (Local / Intranet)"
    : `~${formatUsdAmount(totalMinUsd)}–${formatUsdAmount(totalWorstUsd)}`;

  return {
    dryRun: true,
    providerId: params.provider.id,
    providerKind: params.provider.kind,
    model: params.provider.model,
    isFreeLocalModel: isFreeLocal,
    requiresConfirmation: !isFreeLocal && documents.length > 0,
    displayBadge,
    documents,
    excludedDocuments,
    excludedCount: excludedDocuments.length,
    totalDocuments: documents.length,
    totalChunks,
    totalEstimatedBytes: totalBytes,
    totalEstimatedInputTokens: totalInputTokens,
    totalEstimatedOutputTokens: totalOutputTokens,
    estimatedMinUsd: totalMinUsd,
    estimatedWorstCaseUsd: totalWorstUsd,
  };
}
