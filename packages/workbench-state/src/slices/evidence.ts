import { verifyK5CitationSpan } from "@kveria/editor";
import { ensurePanelVisible } from "@kveria/panel-wm";
import { countGroundedEvidenceCards } from "../helpers/demo-data.ts";
import { parseVisualAnchorTarget } from "../helpers/qcce-helpers.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type EvidenceSlice = Pick<
  WorkbenchState,
  "setEvidenceFilter" | "jumpToEvidenceCard"
>;

/**
 * Manages evidence filtering and evidence card navigation actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createEvidenceSlice(ctx: WorkbenchSliceContext): EvidenceSlice {
  const {
    findExplorerNodeForEvidenceCard,
    get,
    set,
    upsertNoteBufferPreservingSyncMeta,
  } = ctx;
  return {
    setEvidenceFilter: (filter) => {
      set({ evidenceFilter: filter });
    },

    jumpToEvidenceCard: (cardId) => {
      const state = get();
      const card = state.evidenceCards.find((item) => item.id === cardId);
      if (card === undefined) {
        return;
      }
      const matchingNode = findExplorerNodeForEvidenceCard(
        state.explorerSources,
        card,
      );
      if (card.targetKind === "visual") {
        const parsedUri =
          card.visualAnchorUri !== undefined
            ? parseVisualAnchorTarget(card.visualAnchorUri)
            : null;
        const anchorId =
          card.visualAnchorId ??
          parsedUri?.anchorId ??
          matchingNode?.readerAnchorId ??
          state.readerAnchors[0]?.id ??
          null;
        const targetPage =
          card.pageIndex ??
          parsedUri?.pageIndex ??
          matchingNode?.readerPageIndex;
        state.setActiveVisualAnchorId(anchorId);
        set((prev) => {
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, "reader");
          return {
            vaultGrepOpen: false,
            activeTabId: "reader",
            ...(matchingNode !== null
              ? { activeExplorerNodeId: matchingNode.id }
              : {}),
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
            ...(targetPage !== undefined
              ? { readerCurrentPage: targetPage }
              : {}),
          };
        });
        return;
      }

      const targetPath = matchingNode?.path ?? card.sourcePath;
      const fileName =
        matchingNode?.name ??
        card.docTitle ??
        targetPath.split(/[\\/]/).pop() ??
        "Note";
      const reuseActiveUnnamedBuffer =
        state.activeNotePath === null &&
        targetPath.endsWith("/quickstart-note.md");
      const existingBuffer = state.noteBuffersByPath[targetPath];
      const targetText = reuseActiveUnnamedBuffer
        ? state.activeDocumentText
        : (existingBuffer?.text ??
          matchingNode?.documentText ??
          (targetPath === state.activeNotePath
            ? state.activeDocumentText
            : undefined));
      const targetLastSaved = reuseActiveUnnamedBuffer
        ? state.lastSavedDocumentText
        : (existingBuffer?.lastSavedText ??
          matchingNode?.documentText ??
          (targetPath === state.activeNotePath
            ? state.lastSavedDocumentText
            : undefined));
      const targetDirty = reuseActiveUnnamedBuffer
        ? state.noteDirty
        : (existingBuffer?.dirty ?? false);
      const switchingNote =
        !reuseActiveUnnamedBuffer &&
        targetPath.length > 0 &&
        targetPath !== state.activeNotePath;

      if (card.k5Span !== undefined) {
        const verification =
          targetText !== undefined
            ? verifyK5CitationSpan(targetText, card.k5Span)
            : { valid: true as const, reason: "ok" as const };
        const nextCards = !verification.valid
          ? state.evidenceCards.map((item) =>
              item.id === card.id
                ? {
                    ...item,
                    status: "stale" as const,
                    verificationReason: verification.reason,
                  }
                : item,
            )
          : state.evidenceCards;

        set((prev) => {
          const nextLayout = ensurePanelVisible(
            prev.workspaceLayout,
            "notes",
            switchingNote
              ? {
                  title: fileName,
                  notePath: targetPath,
                }
              : undefined,
          );
          return {
            vaultGrepOpen: false,
            ...(!verification.valid
              ? {
                  evidenceCards: nextCards,
                  groundedCardCount: countGroundedEvidenceCards(nextCards),
                }
              : {}),
            activeCitationSpan: { ...card.k5Span! },
            activeTabId: "notes",
            ...(switchingNote ? { activeNotePath: targetPath } : {}),
            ...(matchingNode !== null
              ? { activeExplorerNodeId: matchingNode.id }
              : {}),
            ...(switchingNote &&
            targetText !== undefined &&
            targetLastSaved !== undefined
              ? {
                  activeDocumentText: targetText,
                  lastSavedDocumentText: targetLastSaved,
                  noteDirty: targetDirty,
                  noteBuffersByPath: {
                    ...prev.noteBuffersByPath,
                    [targetPath]: upsertNoteBufferPreservingSyncMeta(
                      prev.noteBuffersByPath[targetPath] ?? existingBuffer,
                      {
                        text: targetText,
                        lastSavedText: targetLastSaved,
                        dirty: targetDirty,
                      },
                    ),
                  },
                }
              : {}),
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        if (switchingNote && existingBuffer === undefined) {
          void get().loadNotePathIntoBuffer(targetPath);
        }
        return;
      }

      set((prev) => {
        const nextLayout = ensurePanelVisible(
          prev.workspaceLayout,
          "notes",
          switchingNote
            ? {
                title: fileName,
                notePath: targetPath,
              }
            : undefined,
        );
        return {
          vaultGrepOpen: false,
          activeTabId: "notes",
          ...(switchingNote ? { activeNotePath: targetPath } : {}),
          ...(matchingNode !== null
            ? { activeExplorerNodeId: matchingNode.id }
            : {}),
          ...(switchingNote &&
          targetText !== undefined &&
          targetLastSaved !== undefined
            ? {
                activeDocumentText: targetText,
                lastSavedDocumentText: targetLastSaved,
                noteDirty: targetDirty,
              }
            : {}),
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
        };
      });
      if (switchingNote && existingBuffer === undefined) {
        void get().loadNotePathIntoBuffer(targetPath);
      }
    },
  };
}
