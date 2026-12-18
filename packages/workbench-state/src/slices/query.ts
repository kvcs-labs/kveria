import type { VaultCoverageTier } from "@kveria/core";
import { ensurePanelVisible } from "@kveria/panel-wm";
import type { L1ExtractionBatchPlan } from "@kveria/retrieval";
import { isAgentProviderPresetBlockedByAirGap } from "../helpers/agent-chat-helpers.ts";
import {
  countGroundedEvidenceCards,
  createDemoEvidenceCards,
} from "../helpers/demo-data.ts";
import { sanitizeUserErrorMessage } from "../helpers/error-sanitizer.ts";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import {
  buildFallbackL1ExtractionPlan,
  buildVaultExtractScopeRequest,
  canAutoExtractWithActiveProvider,
  resolveActiveExtractionProvider,
} from "../helpers/l1-extraction-helpers.ts";
import {
  DEFAULT_QCCE_MAX_CARDS,
  buildSynthesisPromptPreview,
  clampQcceMaxCards,
  estimateEvidenceSynthesis,
  parseAsOfInput,
} from "../helpers/qcce-helpers.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type { EvidenceCard, PendingSynthesisContext } from "../types.ts";

type QuerySlice = Pick<
  WorkbenchState,
  | "setVaultSearchTier"
  | "openQcceSearchDialog"
  | "setQcceQuery"
  | "setQcceAsOfInput"
  | "setQcceMaxCards"
  | "resetQcceQuery"
  | "runQcceQuery"
  | "handoffEvidenceToAgentSynthesis"
  | "clearPendingSynthesisContext"
  | "openL1ExtractConsent"
  | "closeL1ExtractConsent"
  | "retryL1ExtractPlan"
  | "confirmL1Extract"
  | "setL1AutoExtractLocalOnly"
  | "answerQcceHitsFromL0Now"
  | "extractQcceHitDocs"
  | "dismissQcceExtractPrompt"
>;

/**
 * Manages QCCE search, evidence synthesis, and L1 extraction consent/plan actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createQuerySlice(ctx: WorkbenchSliceContext): QuerySlice {
  const {
    buildInMemoryQcceFallbackCards,
    get,
    getBridge,
    loadL1ExtractionPlanForScope,
    runtime,
    set,
  } = ctx;
  return {
    setVaultSearchTier: (tier) => {
      set({
        vaultSearchTier: tier,
        vaultGrepError: null,
        qcceError: null,
      });
    },

    openQcceSearchDialog: (initialQuery) => {
      set({
        vaultGrepOpen: true,
        vaultSearchTier: "qcce",
        qcceError: null,
        ...(initialQuery !== undefined ? { qcceQuery: initialQuery } : {}),
      });
      if (initialQuery !== undefined && initialQuery.trim().length > 0) {
        void get().runQcceQuery({ question: initialQuery });
      }
    },

    setQcceQuery: (query) => {
      set({ qcceQuery: query });
    },

    setQcceAsOfInput: (asOf) => {
      set({ qcceAsOfInput: asOf });
    },

    setQcceMaxCards: (maxCards) => {
      set({ qcceMaxCards: clampQcceMaxCards(maxCards) });
    },

    resetQcceQuery: () => {
      runtime.latestQcceQueryReqSeq += 1;
      const state = get();
      const rootUri =
        state.activeVault?.sources[0]?.rootUri ??
        "$KVERIA_VAULT_PATH/quickstart";
      const seededCards =
        state.activeVault !== null
          ? createDemoEvidenceCards(state.activeDocumentText, rootUri)
          : [];
      set({
        qcceQuery: "",
        qcceAsOfInput: "",
        qcceMaxCards: DEFAULT_QCCE_MAX_CARDS,
        qcceLoading: false,
        qcceError: null,
        qcceLastQuery: null,
        qcceCoverageTier: null,
        qcceDegradedToL0KeywordOnly: false,
        qcceL0FallbackNotice: null,
        qcceLocalQueryCostUsd: 0,
        qcceAsOfCommitSeq: null,
        qcceHeadCommitSeq: null,
        qcceHorizon: null,
        qcceUnextractedMatchedDocIds: [],
        l1HitExtractPlan: null,
        l1ExtractHitsLoading: false,
        l1ExtractPromptDismissed: false,
        evidenceCards: seededCards,
        groundedCardCount: countGroundedEvidenceCards(seededCards),
      });
    },

    runQcceQuery: async (overrides) => {
      const reqSeq = ++runtime.latestQcceQueryReqSeq;
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const rawQuery = overrides?.question ?? state.qcceQuery;
      const question = rawQuery.trim();
      const rawAsOf = overrides?.asOfInput ?? state.qcceAsOfInput;
      const maxCards = clampQcceMaxCards(
        overrides?.maxCards ?? state.qcceMaxCards,
      );

      if (question.length === 0) {
        set({
          qcceQuery: rawQuery,
          qcceAsOfInput: rawAsOf,
          qcceMaxCards: maxCards,
          qcceLoading: false,
          qcceError: null,
          qcceLastQuery: null,
          qcceCoverageTier: null,
          qcceDegradedToL0KeywordOnly: false,
          qcceL0FallbackNotice: null,
          qcceUnextractedMatchedDocIds: [],
          l1HitExtractPlan: null,
          l1ExtractHitsLoading: false,
          l1ExtractPromptDismissed: false,
        });
        return null;
      }

      const { asOf, maxRevealOrdinal } = parseAsOfInput(rawAsOf);
      set({
        qcceQuery: rawQuery,
        qcceAsOfInput: rawAsOf,
        qcceMaxCards: maxCards,
        qcceLoading: true,
        qcceError: null,
      });

      try {
        const bridge = getBridge();
        if (bridge?.queryQcce !== undefined && state.activeVault !== null) {
          const response = await bridge.queryQcce({
            vaultId: state.activeVault.id,
            question,
            maxCards,
            ...(maxRevealOrdinal !== null ? { maxRevealOrdinal } : {}),
            ...(asOf !== null ? { asOf } : {}),
            locale: state.locale,
          });
          if (reqSeq !== runtime.latestQcceQueryReqSeq) {
            return null;
          }

          const mappedCards: EvidenceCard[] =
            response.evidenceCards !== undefined
              ? [...response.evidenceCards]
              : (response.qcce?.cards ?? []).map((card) => ({
                  id: card.assertionId,
                  title: `${card.subjectLabel ?? card.subjectId} · ${card.predicate} · ${card.objectLabel ?? card.objectRef}`,
                  targetKind: "note" as const,
                  status: card.needsReview
                    ? ("stale" as const)
                    : ("grounded" as const),
                  sourceId: card.docId,
                  sourcePath: card.docId,
                  quote: card.quote,
                  quoteSha256: card.quoteSha256,
                  k5Span: {
                    charStart: card.charStart,
                    charEnd: card.charEnd,
                    quote: card.quote,
                    quoteSha256: card.quoteSha256,
                    docId: card.docId,
                    blockId: card.blockId,
                  },
                  docTitle: card.docId,
                  origin: "qcce-l1" as const,
                  hopDistance: card.hopDistance,
                  revealOrdinal: card.revealOrdinal,
                  commitId: card.commitId,
                }));

          const coverageTier: VaultCoverageTier =
            response.coverageTier ??
            response.qcce?.coverage?.tier ??
            (mappedCards.some((c) => c.origin !== "l0-fts5")
              ? "L1_PARTIAL"
              : "L0_INDEXED");
          const degraded =
            response.degradedToL0KeywordOnly ??
            (coverageTier === "L0_INDEXED" ||
              ((response.qcce?.cards?.length ?? 0) === 0 &&
                (response.ftsHits?.length ?? 0) > 0));
          const fallbackNotice =
            response.l0FallbackNotice !== undefined
              ? response.l0FallbackNotice
              : degraded
                ? (response.qcce?.coverage?.disclosure?.message ??
                  t.qcceL0FallbackBanner)
                : null;
          const localCost = response.localQueryCostUsd ?? 0;
          const asOfSeq = response.asOfCommitSeq ?? maxRevealOrdinal ?? 0;
          const headSeq = response.headCommitSeq ?? asOfSeq;
          const horizon =
            response.horizon !== undefined
              ? response.horizon
              : (asOf ?? maxRevealOrdinal ?? null);

          const unextractedIds =
            response.unextractedMatchedDocIds ??
            response.qcce?.coverage?.unextractedMatchedDocIds ??
            [];
          let hitExtractPlan = response.l1ExtractPlan ?? null;
          if (
            unextractedIds.length > 0 &&
            hitExtractPlan === null &&
            bridge.vaultExtractPlan !== undefined
          ) {
            try {
              const extraction = resolveActiveExtractionProvider(
                state.profile,
                state.activePluginContributions,
                state.agentSelectedProviderId,
                state.privacyCostSettings.airGapped,
              );
              if (
                isAgentProviderPresetBlockedByAirGap(
                  extraction.preset,
                  state.privacyCostSettings.airGapped,
                )
              ) {
                hitExtractPlan = null;
              } else {
                const planRes = await bridge.vaultExtractPlan({
                  vaultId: state.activeVault.id,
                  scope: { docIds: [...unextractedIds] },
                  provider: extraction.provider,
                });
                if (reqSeq !== runtime.latestQcceQueryReqSeq) {
                  return null;
                }
                hitExtractPlan = planRes.plan;
              }
            } catch {
              hitExtractPlan = null;
            }
          }

          set({
            qcceLoading: false,
            qcceError: null,
            qcceLastQuery: question,
            qcceCoverageTier: coverageTier,
            qcceDegradedToL0KeywordOnly: degraded,
            qcceL0FallbackNotice: fallbackNotice,
            qcceLocalQueryCostUsd: localCost,
            qcceAsOfCommitSeq: asOfSeq,
            qcceHeadCommitSeq: headSeq,
            qcceHorizon: horizon,
            qcceUnextractedMatchedDocIds: unextractedIds,
            l1HitExtractPlan: hitExtractPlan,
            l1ExtractHitsLoading: false,
            l1ExtractPromptDismissed: false,
            evidenceCards: mappedCards,
            groundedCardCount: countGroundedEvidenceCards(mappedCards),
          });

          return {
            question,
            cards: mappedCards,
            coverageTier,
            degradedToL0KeywordOnly: degraded,
            l0FallbackNotice: fallbackNotice,
            localQueryCostUsd: localCost,
            asOfCommitSeq: asOfSeq,
            headCommitSeq: headSeq,
            horizon,
          };
        }

        const fallbackCards = buildInMemoryQcceFallbackCards({
          question,
          maxCards,
          explorerSources: state.explorerSources,
          noteBuffersByPath: state.noteBuffersByPath,
          activeNotePath: state.activeNotePath,
          activeDocumentText: state.activeDocumentText,
          existingCards: state.evidenceCards,
        });
        if (reqSeq !== runtime.latestQcceQueryReqSeq) {
          return null;
        }

        const coverageTier: VaultCoverageTier = "L0_INDEXED";
        const degraded = true;
        const fallbackNotice = t.qcceL0FallbackBanner;
        const asOfSeq = maxRevealOrdinal ?? 0;
        const horizon = asOf ?? maxRevealOrdinal ?? null;
        const fallbackUnextractedIds = [
          ...new Set(
            fallbackCards
              .filter((card) => card.origin === "l0-fts5")
              .map((card) => card.sourceId),
          ),
        ];
        let fallbackHitPlan: L1ExtractionBatchPlan | null = null;
        if (fallbackUnextractedIds.length > 0) {
          try {
            const extraction = resolveActiveExtractionProvider(
              state.profile,
              state.activePluginContributions,
              state.agentSelectedProviderId,
              state.privacyCostSettings.airGapped,
            );
            fallbackHitPlan = isAgentProviderPresetBlockedByAirGap(
              extraction.preset,
              state.privacyCostSettings.airGapped,
            )
              ? null
              : buildFallbackL1ExtractionPlan({
                  scope: {
                    kind: "query-hits",
                    label: fallbackUnextractedIds.length.toString(),
                    docIds: fallbackUnextractedIds,
                  },
                  explorerNodes: state.explorerSources,
                  evidenceCards: fallbackCards,
                  provider: extraction.provider,
                  locale: state.locale,
                });
          } catch {
            fallbackHitPlan = null;
          }
        }

        set({
          qcceLoading: false,
          qcceError: null,
          qcceLastQuery: question,
          qcceCoverageTier: coverageTier,
          qcceDegradedToL0KeywordOnly: degraded,
          qcceL0FallbackNotice: fallbackNotice,
          qcceLocalQueryCostUsd: 0,
          qcceAsOfCommitSeq: asOfSeq,
          qcceHeadCommitSeq: 0,
          qcceHorizon: horizon,
          qcceUnextractedMatchedDocIds: fallbackUnextractedIds,
          l1HitExtractPlan: fallbackHitPlan,
          l1ExtractHitsLoading: false,
          l1ExtractPromptDismissed: false,
          evidenceCards: fallbackCards,
          groundedCardCount: countGroundedEvidenceCards(fallbackCards),
        });

        return {
          question,
          cards: fallbackCards,
          coverageTier,
          degradedToL0KeywordOnly: degraded,
          l0FallbackNotice: fallbackNotice,
          localQueryCostUsd: 0,
          asOfCommitSeq: asOfSeq,
          headCommitSeq: 0,
          horizon,
        };
      } catch (error: unknown) {
        if (reqSeq !== runtime.latestQcceQueryReqSeq) {
          return null;
        }
        set({
          qcceLoading: false,
          qcceError: sanitizeUserErrorMessage(error, get().locale),
        });
        return null;
      }
    },

    handoffEvidenceToAgentSynthesis: (options) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      const requestedIds = options?.cardIds;
      const candidateCards =
        requestedIds !== undefined
          ? state.evidenceCards.filter((card) => requestedIds.includes(card.id))
          : state.evidenceFilter === "all"
            ? state.evidenceCards
            : state.evidenceCards.filter(
                (card) => card.status === state.evidenceFilter,
              );
      const selectedCards = (
        candidateCards.length > 0 ? candidateCards : state.evidenceCards
      ).slice(0, DEFAULT_QCCE_MAX_CARDS);

      if (selectedCards.length === 0) {
        return null;
      }

      const queryText = (state.qcceLastQuery ?? state.qcceQuery).trim();
      const estimate = estimateEvidenceSynthesis(
        selectedCards,
        state.profile,
        state.privacyCostSettings.airGapped,
      );
      const context: PendingSynthesisContext = {
        id: `synth-${++runtime.nextSynthesisSeq}`,
        query: queryText,
        createdAt: new Date().toISOString(),
        cards: selectedCards,
        coverageTier: state.qcceCoverageTier ?? "L0_INDEXED",
        degradedToL0KeywordOnly: state.qcceDegradedToL0KeywordOnly,
        asOfCommitSeq: state.qcceAsOfCommitSeq ?? 0,
        estimatedTokens: estimate.estimatedTokens,
        estimatedCostUsd: estimate.estimatedCostUsd,
        isLocalProvider: estimate.isLocalProvider,
        promptPreview: buildSynthesisPromptPreview(queryText, selectedCards),
      };

      const notice = t.qcceSynthesizeHandoffNotice.replace(
        "{count}",
        String(selectedCards.length),
      );

      set((prev) => {
        const nextLayout = ensurePanelVisible(prev.workspaceLayout, "agents");
        return {
          pendingSynthesisContext: context,
          synthesisHandoffNotice: notice,
          vaultGrepOpen: false,
          activeTabId: "agents",
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });

      return context;
    },

    clearPendingSynthesisContext: () => {
      set({
        pendingSynthesisContext: null,
        synthesisHandoffNotice: null,
      });
    },

    openL1ExtractConsent: async (scope) => {
      runtime.latestL1PlanReqSeq += 1;
      set({
        l1ExtractDialogOpen: true,
        l1ExtractScope: scope,
        l1ExtractPlan: null,
        l1ExtractPlanLoading: true,
        l1ExtractPlanError: null,
        l1ExtractError: null,
        l1ExtractNotice: null,
      });
      await loadL1ExtractionPlanForScope(scope);
    },

    closeL1ExtractConsent: () => {
      if (get().l1ExtractRunning) {
        return;
      }
      runtime.latestL1PlanReqSeq += 1;
      set({
        l1ExtractDialogOpen: false,
        l1ExtractScope: null,
        l1ExtractPlan: null,
        l1ExtractPlanLoading: false,
        l1ExtractPlanError: null,
        l1ExtractError: null,
      });
    },

    retryL1ExtractPlan: async () => {
      const scope = get().l1ExtractScope;
      if (scope === null) {
        return;
      }
      await loadL1ExtractionPlanForScope(scope);
    },

    confirmL1Extract: async () => {
      const state = get();
      const scope = state.l1ExtractScope;
      const plan = state.l1ExtractPlan;
      const t = getWorkbenchTranslations(state.locale);
      const { preset, provider } = resolveActiveExtractionProvider(
        state.profile,
        state.activePluginContributions,
        state.agentSelectedProviderId,
        state.privacyCostSettings.airGapped,
      );
      if (
        isAgentProviderPresetBlockedByAirGap(
          preset,
          state.privacyCostSettings.airGapped,
        )
      ) {
        set({
          l1ExtractError: t.l1ExtractAirGapBlocked.replace(
            "{provider}",
            preset.label,
          ),
        });
        return false;
      }
      if (
        scope === null ||
        plan === null ||
        state.l1ExtractRunning ||
        plan.totalDocuments === 0
      ) {
        return false;
      }
      const bridge = getBridge();
      set({ l1ExtractRunning: true, l1ExtractError: null });
      try {
        if (
          bridge?.vaultExtractRun !== undefined &&
          state.activeVault !== null
        ) {
          const scopeRequest = buildVaultExtractScopeRequest(scope);
          const res = await bridge.vaultExtractRun({
            vaultId: state.activeVault.id,
            ...(scopeRequest !== undefined ? { scope: scopeRequest } : {}),
            provider,
            confirmed: true,
            trigger:
              scope.kind === "query-hits" || scope.kind === "docs"
                ? "on-demand"
                : "batch",
          });
          const processedSet = new Set(res.processedDocIds);
          const notice = t.l1ExtractResultNoticeFormat
            .replace("{processed}", String(res.processedDocIds.length))
            .replace("{failed}", String(res.failedDocs.length));
          set((prev) => {
            const remaining = prev.qcceUnextractedMatchedDocIds.filter(
              (docId) => !processedSet.has(docId),
            );
            return {
              l1ExtractRunning: false,
              l1ExtractDialogOpen: false,
              l1ExtractScope: null,
              l1ExtractPlan: null,
              l1ExtractPlanError: null,
              l1ExtractNotice: notice,
              qcceUnextractedMatchedDocIds: remaining,
              l1HitExtractPlan:
                remaining.length === 0 ? null : prev.l1HitExtractPlan,
              l1ExtractPromptDismissed:
                remaining.length === 0 ? false : prev.l1ExtractPromptDismissed,
            };
          });
          return res.status === "completed" || res.processedDocIds.length > 0;
        }

        const processedDocIds = plan.documents.map((doc) => doc.docId);
        const processedSet = new Set(processedDocIds);
        const notice = t.l1ExtractResultNoticeFormat
          .replace("{processed}", String(processedDocIds.length))
          .replace("{failed}", "0");
        set((prev) => {
          const remaining = prev.qcceUnextractedMatchedDocIds.filter(
            (docId) => !processedSet.has(docId),
          );
          return {
            l1ExtractRunning: false,
            l1ExtractDialogOpen: false,
            l1ExtractScope: null,
            l1ExtractPlan: null,
            l1ExtractPlanError: null,
            l1ExtractNotice: notice,
            qcceUnextractedMatchedDocIds: remaining,
            l1HitExtractPlan:
              remaining.length === 0 ? null : prev.l1HitExtractPlan,
            l1ExtractPromptDismissed:
              remaining.length === 0 ? false : prev.l1ExtractPromptDismissed,
          };
        });
        return true;
      } catch (error: unknown) {
        set({
          l1ExtractRunning: false,
          l1ExtractError: sanitizeUserErrorMessage(error, get().locale),
        });
        return false;
      }
    },

    setL1AutoExtractLocalOnly: (enabled) => {
      const state = get();
      if (!enabled) {
        set({ l1AutoExtractLocalOnly: false });
        return;
      }
      const plan = state.l1ExtractPlan ?? state.l1HitExtractPlan;
      const freeLocal =
        plan !== null
          ? plan.isFreeLocalModel
          : canAutoExtractWithActiveProvider(
              state.profile,
              state.activePluginContributions,
              state.agentSelectedProviderId,
              state.privacyCostSettings.airGapped,
            );
      set({ l1AutoExtractLocalOnly: freeLocal });
    },

    answerQcceHitsFromL0Now: () => {
      set({ l1ExtractPromptDismissed: true });
    },

    extractQcceHitDocs: async () => {
      const state = get();
      const ids = state.qcceUnextractedMatchedDocIds;
      if (ids.length === 0) {
        return;
      }
      const t = getWorkbenchTranslations(state.locale);
      set({ l1ExtractHitsLoading: true });
      try {
        await get().openL1ExtractConsent({
          kind: "query-hits",
          label: t.l1ExtractScopeQueryHitsLabel.replace(
            "{count}",
            String(ids.length),
          ),
          docIds: [...ids],
        });
      } finally {
        set({ l1ExtractHitsLoading: false });
      }
    },

    dismissQcceExtractPrompt: () => {
      set({ l1ExtractPromptDismissed: true });
    },
  };
}
