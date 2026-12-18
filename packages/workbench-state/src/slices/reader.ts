import {
  applyMachineOcrResult,
  applyUserOcrCorrection,
  buildKveriaAnchorUri,
  getEffectiveOcrText,
  parseKveriaAnchorUri,
} from "@kveria/core";
import type { VisualAnchorPreview } from "@kveria/core";
import { ensurePanelVisible } from "@kveria/panel-wm";
import {
  clampZoomPercent,
  mergeAnnotationsIntoReaderAnchors,
  resolveReaderPageIndex,
} from "@kveria/reader";
import type {
  NormalizedBbox,
  PdfDocumentHandle,
  VisualBookmark,
} from "@kveria/reader";
import { getWorkbenchTranslations } from "../helpers/i18n.ts";
import { loadPdfDocumentFromSource } from "../helpers/reader-pdf.ts";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";
import type { KveriaRendererBridge } from "../types.ts";

type ReaderSlice = Pick<
  WorkbenchState,
  | "setReaderCurrentPage"
  | "setReaderZoomPercent"
  | "setReaderDirection"
  | "setReaderTwoPageSpread"
  | "enterReaderFullscreen"
  | "exitReaderFullscreen"
  | "toggleReaderFullscreen"
  | "setReaderBookChapterIndex"
  | "setActiveVisualAnchorId"
  | "addVisualBookmark"
  | "removeVisualBookmark"
  | "jumpToVisualBookmark"
  | "loadReaderDocument"
  | "openReaderVisualDocument"
  | "loadReaderAnnotations"
  | "saveReaderAnnotation"
  | "deleteReaderAnnotation"
  | "applyReaderUserOcrCorrection"
  | "applyReaderMachineOcr"
  | "exportReaderCompanionNote"
  | "copyReaderAnchorLink"
  | "resolveAnchorPreview"
  | "jumpToVisualAnchorUri"
>;

/**
 * Manages reader navigation, visual annotations, OCR, bookmarks, and anchor link actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createReaderSlice(ctx: WorkbenchSliceContext): ReaderSlice {
  const {
    beginReaderDocumentTransition,
    disposeReaderPdfDocument,
    findNodeByPathInTree,
    get,
    getBridge,
    host,
    isFocusedActiveReaderTab,
    localizeEbookParseError,
    mergeLocalVisualAnnotationEntry,
    refreshExplorerTreeNonDestructive,
    runtime,
    set,
    visualBboxTupleMatches,
  } = ctx;
  return {
    setReaderCurrentPage: (pageIndex) => {
      const state = get();
      const maxIndex = Math.max(0, state.readerPages.length - 1);
      const safePage = Number.isFinite(pageIndex)
        ? Math.max(0, Math.min(maxIndex, Math.trunc(pageIndex)))
        : 0;
      set({
        readerCurrentPage: safePage,
        ...(state.readerPendingHighlight !== null &&
        state.readerPendingHighlight.pageIndex !== safePage
          ? { readerPendingHighlight: null }
          : {}),
      });
    },

    setReaderZoomPercent: (zoomPercent) => {
      set({ readerZoomPercent: clampZoomPercent(zoomPercent) });
    },

    setReaderDirection: (direction) => {
      set({ readerDirection: direction });
    },

    setReaderTwoPageSpread: (twoPageSpread) => {
      set({ readerTwoPageSpread: twoPageSpread });
    },

    enterReaderFullscreen: () => {
      const state = get();
      if (!isFocusedActiveReaderTab(state.workspaceLayout)) {
        return false;
      }
      if (!state.readerFullscreen) {
        set({ readerFullscreen: true });
      }
      return true;
    },

    exitReaderFullscreen: () => {
      if (!get().readerFullscreen) {
        return;
      }
      set({ readerFullscreen: false });
    },

    toggleReaderFullscreen: () => {
      const state = get();
      if (state.readerFullscreen) {
        set({ readerFullscreen: false });
        return false;
      }
      if (!isFocusedActiveReaderTab(state.workspaceLayout)) {
        return false;
      }
      set({ readerFullscreen: true });
      return true;
    },

    setReaderBookChapterIndex: (nextChapterIndex) => {
      const state = get();
      const chapterCount = state.readerBook?.chapters.length ?? 0;
      const clamped =
        chapterCount <= 0
          ? 0
          : Math.max(
              0,
              Math.min(
                chapterCount - 1,
                Number.isFinite(nextChapterIndex)
                  ? Math.trunc(nextChapterIndex)
                  : 0,
              ),
            );
      set({ readerBookChapterIndex: clamped });
    },

    setActiveVisualAnchorId: (anchorId) => {
      const state = get();
      const merged = mergeAnnotationsIntoReaderAnchors(
        state.readerPages,
        state.readerAnchors,
        state.readerAnnotations,
      );
      const target =
        anchorId === null
          ? null
          : (merged.find((item) => item.id === anchorId) ?? null);
      let targetPage = target?.pageIndex;
      if (targetPage === undefined && anchorId !== null) {
        const annotation = state.readerAnnotations.find(
          (item) => item.anchorId === anchorId,
        );
        if (annotation !== undefined) {
          targetPage = resolveReaderPageIndex(
            state.readerPages,
            annotation.pageOrEntry,
          );
        }
      }
      set({
        activeVisualAnchorId: anchorId,
        ...(targetPage !== undefined ? { readerCurrentPage: targetPage } : {}),
        ...(anchorId === null ? { readerPendingHighlight: null } : {}),
      });
    },

    addVisualBookmark: (bookmark) => {
      const state = get();
      const pageIndex =
        bookmark?.pageIndex !== undefined
          ? Math.max(
              0,
              Math.min(
                Math.max(0, state.readerPages.length - 1),
                Math.trunc(bookmark.pageIndex),
              ),
            )
          : state.readerCurrentPage;
      const pageItem = state.readerPages[pageIndex];
      const activeAnchor =
        state.activeVisualAnchorId !== null
          ? (state.readerAnchors.find(
              (a) => a.id === state.activeVisualAnchorId,
            ) ?? null)
          : null;
      const uniqueSuffix =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const nextBookmark: VisualBookmark = {
        id: bookmark?.id ?? `bm-${pageIndex}-${uniqueSuffix}`,
        pageIndex,
        label:
          bookmark?.label ??
          `Page ${pageIndex + 1}${pageItem ? ` — ${pageItem.label}` : ""}`,
        createdAt: bookmark?.createdAt ?? new Date().toISOString(),
        ...(bookmark?.bbox !== undefined
          ? { bbox: bookmark.bbox }
          : activeAnchor !== null && activeAnchor.pageIndex === pageIndex
            ? { bbox: activeAnchor.bbox }
            : {}),
      };
      set({ readerBookmarks: [...state.readerBookmarks, nextBookmark] });
      return nextBookmark;
    },

    removeVisualBookmark: (bookmarkId) => {
      set((prev) => ({
        readerBookmarks: prev.readerBookmarks.filter(
          (item) => item.id !== bookmarkId,
        ),
      }));
    },

    jumpToVisualBookmark: (bookmarkId) => {
      const state = get();
      const found = state.readerBookmarks.find(
        (item) => item.id === bookmarkId,
      );
      if (found === undefined) {
        return;
      }
      const maxIndex = Math.max(0, state.readerPages.length - 1);
      set({
        readerCurrentPage: Math.max(0, Math.min(maxIndex, found.pageIndex)),
      });
    },

    loadReaderDocument: (pages, options = {}) => {
      const anchors = options.anchors ?? [];
      beginReaderDocumentTransition();
      set((prev) => {
        const docChanged =
          options.docId !== undefined && options.docId !== prev.readerDocId;
        return {
          readerPages: pages,
          readerPdfDocument: null,
          readerBook: null,
          readerBookChapterIndex: 0,
          readerEbookErrorCode: null,
          readerAnchors: anchors,
          readerAnnotations:
            options.annotations !== undefined
              ? options.annotations
              : docChanged
                ? []
                : prev.readerAnnotations,
          readerDocId:
            options.docId !== undefined ? options.docId : prev.readerDocId,
          readerSourcePath:
            options.sourcePath !== undefined
              ? options.sourcePath
              : prev.readerSourcePath,
          readerCurrentPage: 0,
          readerDirection: options.readingDirection ?? prev.readerDirection,
          activeVisualAnchorId: anchors[0]?.id ?? null,
          readerPendingHighlight: null,
          readerNotice: null,
          readerErrorMessage: options.errorMessage ?? null,
        };
      });
    },

    openReaderVisualDocument: async ({ docId, filePath }) => {
      const state = get();
      const bridge = getBridge();
      const requestSeq = beginReaderDocumentTransition();
      if (
        bridge?.readVisualDocument !== undefined &&
        state.activeVault !== null
      ) {
        let res: Awaited<
          ReturnType<NonNullable<KveriaRendererBridge["readVisualDocument"]>>
        >;
        try {
          res = await bridge.readVisualDocument({
            vaultId: state.activeVault.id,
            ...(docId !== undefined ? { docId } : {}),
            ...(filePath !== undefined ? { filePath } : {}),
          });
        } catch {
          if (requestSeq === runtime.latestReaderPdfLoadSeq) {
            set({
              readerNotice: getWorkbenchTranslations(state.locale)
                .readerVisualDocumentLoadFailed,
            });
          }
          return false;
        }
        if (requestSeq !== runtime.latestReaderPdfLoadSeq) {
          return false;
        }

        let pdfDocument: PdfDocumentHandle | null = null;
        let pdfErrorMessage: string | null = null;
        const firstPage = res.pages[0];
        if (
          res.mediaKind === "pdf" &&
          res.errorMessage === undefined &&
          firstPage !== undefined &&
          firstPage.mimeType === "application/pdf"
        ) {
          try {
            const handle = await loadPdfDocumentFromSource(firstPage.src);
            if (requestSeq !== runtime.latestReaderPdfLoadSeq) {
              disposeReaderPdfDocument(handle);
              return false;
            }
            pdfDocument = handle;
          } catch {
            if (requestSeq !== runtime.latestReaderPdfLoadSeq) {
              return false;
            }
            pdfErrorMessage = getWorkbenchTranslations(
              get().locale,
            ).readerPdfDocumentLoadFailed;
          }
        }

        const localizedEbookError =
          res.ebookErrorCode !== undefined
            ? localizeEbookParseError(
                res.ebookErrorCode,
                state.locale,
                res.errorMessage,
              )
            : null;

        set((prev) => {
          const nextLayout = ensurePanelVisible(prev.workspaceLayout, "reader");
          return {
            readerPages: res.pages,
            readerPdfDocument: pdfDocument,
            readerBook: res.book ?? null,
            readerBookChapterIndex: 0,
            readerEbookErrorCode: res.ebookErrorCode ?? null,
            readerAnchors: [],
            readerAnnotations: res.annotations,
            readerDocId: res.docId,
            readerSourcePath: res.relativePath,
            readerCurrentPage: 0,
            readerZoomPercent: 100,
            readerDirection: res.readingDirection ?? prev.readerDirection,
            activeVisualAnchorId: null,
            readerPendingHighlight: null,
            readerErrorMessage:
              localizedEbookError ?? res.errorMessage ?? pdfErrorMessage,
            readerNotice: null,
            activeTabId: "reader",
            workspaceLayout: nextLayout,
            layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          };
        });
        return true;
      }
      if (docId !== undefined && docId !== state.readerDocId) {
        set({
          readerDocId: docId,
          ...(filePath !== undefined ? { readerSourcePath: filePath } : {}),
          readerAnnotations: [],
          readerBook: null,
          readerBookChapterIndex: 0,
          readerEbookErrorCode: null,
        });
      } else if (filePath !== undefined) {
        set({ readerSourcePath: filePath });
      }
      set({ activeTabId: "reader", readerPendingHighlight: null });
      if (
        docId !== undefined &&
        bridge?.readAnnotations !== undefined &&
        state.activeVault !== null
      ) {
        await get().loadReaderAnnotations(docId, filePath ?? null);
      }
      return true;
    },

    loadReaderAnnotations: async (docId, sourcePath) => {
      const state = get();
      const targetDocId = docId !== undefined ? docId : state.readerDocId;
      set({
        readerDocId: targetDocId,
        ...(sourcePath !== undefined ? { readerSourcePath: sourcePath } : {}),
        readerNotice: null,
      });
      if (targetDocId === null) {
        set({ readerAnnotations: [] });
        return false;
      }
      const bridge = getBridge();
      if (bridge?.readAnnotations !== undefined && state.activeVault !== null) {
        try {
          const res = await bridge.readAnnotations({
            vaultId: state.activeVault.id,
            docId: targetDocId,
          });
          set({ readerAnnotations: res.annotations, readerNotice: null });
          return true;
        } catch {
          set({
            readerNotice: getWorkbenchTranslations(state.locale)
              .readerAnnotationSaveFailed,
          });
          return false;
        }
      }
      if (docId !== undefined && docId !== state.readerDocId) {
        set({ readerAnnotations: [] });
      }
      return true;
    },

    saveReaderAnnotation: async (input) => {
      const state = get();
      const docId = state.readerDocId;
      if (docId === null) {
        return false;
      }
      const bridge = getBridge();
      try {
        if (
          bridge?.upsertAnnotation !== undefined &&
          state.activeVault !== null
        ) {
          const res = await bridge.upsertAnnotation({
            vaultId: state.activeVault.id,
            docId,
            annotation: input,
          });
          set({ readerAnnotations: res.annotations, readerNotice: null });
          return true;
        }
        const existing = state.readerAnnotations.find(
          (item) => item.anchorId === input.anchorId,
        );
        const merged = mergeLocalVisualAnnotationEntry(
          existing,
          input,
          new Date().toISOString(),
        );
        set((prev) => ({
          readerAnnotations: [
            ...prev.readerAnnotations.filter(
              (item) => item.anchorId !== merged.anchorId,
            ),
            merged,
          ],
          readerNotice: null,
        }));
        return true;
      } catch {
        set({
          readerNotice: getWorkbenchTranslations(state.locale)
            .readerAnnotationSaveFailed,
        });
        return false;
      }
    },

    deleteReaderAnnotation: async (anchorId) => {
      const state = get();
      const docId = state.readerDocId;
      if (docId === null) {
        return false;
      }
      const bridge = getBridge();
      try {
        if (
          bridge?.deleteAnnotation !== undefined &&
          state.activeVault !== null
        ) {
          const res = await bridge.deleteAnnotation({
            vaultId: state.activeVault.id,
            docId,
            anchorId,
          });
          set((prev) => ({
            readerAnnotations: res.annotations,
            readerNotice: null,
            ...(prev.activeVisualAnchorId === anchorId
              ? { activeVisualAnchorId: null, readerPendingHighlight: null }
              : {}),
          }));
          return true;
        }
        set((prev) => ({
          readerAnnotations: prev.readerAnnotations.filter(
            (item) => item.anchorId !== anchorId,
          ),
          readerNotice: null,
          ...(prev.activeVisualAnchorId === anchorId
            ? { activeVisualAnchorId: null, readerPendingHighlight: null }
            : {}),
        }));
        return true;
      } catch {
        set({
          readerNotice: getWorkbenchTranslations(state.locale)
            .readerAnnotationSaveFailed,
        });
        return false;
      }
    },

    applyReaderUserOcrCorrection: async (anchorId, userCorrectedText) => {
      const state = get();
      const docId = state.readerDocId;
      if (docId === null) {
        return false;
      }
      const bridge = getBridge();
      try {
        if (
          bridge?.applyUserOcrCorrection !== undefined &&
          state.activeVault !== null
        ) {
          const res = await bridge.applyUserOcrCorrection({
            vaultId: state.activeVault.id,
            docId,
            anchorId,
            userCorrectedText,
          });
          set({ readerAnnotations: res.annotations, readerNotice: null });
          return true;
        }
        const existing = state.readerAnnotations.find(
          (item) => item.anchorId === anchorId,
        );
        if (existing === undefined) {
          return false;
        }
        const updated = applyUserOcrCorrection(existing, {
          userCorrectedText,
        });
        set((prev) => ({
          readerAnnotations: prev.readerAnnotations.map((item) =>
            item.anchorId === anchorId ? updated : item,
          ),
          readerNotice: null,
        }));
        return true;
      } catch {
        set({
          readerNotice: getWorkbenchTranslations(state.locale)
            .readerAnnotationSaveFailed,
        });
        return false;
      }
    },

    applyReaderMachineOcr: async (anchorId, machineOcrText, cropSha256) => {
      const state = get();
      const docId = state.readerDocId;
      if (docId === null) {
        return false;
      }
      const bridge = getBridge();
      try {
        if (
          bridge?.applyMachineOcr !== undefined &&
          state.activeVault !== null
        ) {
          const res = await bridge.applyMachineOcr({
            vaultId: state.activeVault.id,
            docId,
            anchorId,
            machineOcrText,
            ...(cropSha256 !== undefined ? { cropSha256 } : {}),
          });
          set({ readerAnnotations: res.annotations, readerNotice: null });
          return true;
        }
        const existing = state.readerAnnotations.find(
          (item) => item.anchorId === anchorId,
        );
        if (existing === undefined) {
          return false;
        }
        const updated = applyMachineOcrResult(existing, {
          machineOcrText,
          ...(cropSha256 !== undefined ? { cropSha256 } : {}),
        });
        set((prev) => ({
          readerAnnotations: prev.readerAnnotations.map((item) =>
            item.anchorId === anchorId ? updated : item,
          ),
          readerNotice: null,
        }));
        return true;
      } catch {
        set({
          readerNotice: getWorkbenchTranslations(state.locale)
            .readerAnnotationSaveFailed,
        });
        return false;
      }
    },

    exportReaderCompanionNote: async (options) => {
      const state = get();
      const docId = state.readerDocId;
      const t = getWorkbenchTranslations(state.locale);
      if (docId === null) {
        set({ readerNotice: t.readerCompanionNoteExportFailed });
        return null;
      }
      const bridge = getBridge();
      if (
        bridge?.exportCompanionNote === undefined ||
        state.activeVault === null
      ) {
        set({ readerNotice: t.readerCompanionNoteExportFailed });
        return null;
      }
      try {
        const activeNoteNode =
          state.activeNotePath !== null
            ? findNodeByPathInTree(state.explorerSources, state.activeNotePath)
            : null;
        const res = await bridge.exportCompanionNote({
          vaultId: state.activeVault.id,
          docId,
          ...(options?.title !== undefined ? { title: options.title } : {}),
          ...(state.activeNotePath !== null
            ? { activePath: state.activeNotePath }
            : {}),
          ...(activeNoteNode?.sourceRefId !== undefined
            ? { activeSourceRefId: activeNoteNode.sourceRefId }
            : {}),
          autoRenameOnCollision: true,
        });
        set({
          readerNotice: t.readerCompanionNoteExported.replace(
            "{path}",
            res.relativePath,
          ),
        });
        if (bridge.scanVaultTree !== undefined) {
          await refreshExplorerTreeNonDestructive(bridge, state.activeVault.id);
        }
        return {
          relativePath: res.relativePath,
          filePath: res.filePath,
          collided: res.collided,
        };
      } catch {
        set({ readerNotice: t.readerCompanionNoteExportFailed });
        return null;
      }
    },

    copyReaderAnchorLink: async (uri) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      try {
        parseKveriaAnchorUri(uri);
      } catch {
        set({ readerNotice: t.readerAnchorJumpFailed });
        return;
      }
      if (host.writeClipboardText !== undefined) {
        try {
          await host.writeClipboardText(uri);
        } catch {
          // Clipboard permission failure is non-fatal; notice still confirms link.
        }
      }
      set({ readerNotice: t.readerAnchorLinkCopied });
    },

    resolveAnchorPreview: async (uri) => {
      let parsed;
      try {
        parsed = parseKveriaAnchorUri(uri);
      } catch {
        return null;
      }
      const state = get();
      const bridge = getBridge();
      if (
        bridge?.resolveAnchorPreview !== undefined &&
        state.activeVault !== null
      ) {
        try {
          return await bridge.resolveAnchorPreview({
            vaultId: state.activeVault.id,
            uri,
          });
        } catch {
          return null;
        }
      }
      const pageIndex = resolveReaderPageIndex(
        state.readerPages,
        parsed.pageOrEntry,
      );
      const page = state.readerPages[pageIndex];
      const annotation =
        (parsed.anchorId !== undefined
          ? state.readerAnnotations.find(
              (item) => item.anchorId === parsed.anchorId,
            )
          : undefined) ??
        state.readerAnnotations.find(
          (item) =>
            item.pageOrEntry === parsed.pageOrEntry &&
            visualBboxTupleMatches(
              [
                item.normalizedBbox.x,
                item.normalizedBbox.y,
                item.normalizedBbox.width,
                item.normalizedBbox.height,
              ],
              parsed.normalizedBbox,
            ),
        );
      const resolvedAnchorId = annotation?.anchorId ?? parsed.anchorId;
      const ocrText =
        annotation !== undefined ? getEffectiveOcrText(annotation).trim() : "";
      const resolvedUri = (() => {
        try {
          return buildKveriaAnchorUri({
            docId: parsed.docId,
            pageOrEntry: parsed.pageOrEntry,
            normalizedBbox: parsed.normalizedBbox,
            ...(resolvedAnchorId !== undefined
              ? { anchorId: resolvedAnchorId }
              : {}),
          });
        } catch {
          return uri;
        }
      })();
      const base: VisualAnchorPreview = {
        uri: resolvedUri,
        docId: parsed.docId,
        pageOrEntry: parsed.pageOrEntry,
        pageIndex,
        normalizedBbox: parsed.normalizedBbox,
        ...(resolvedAnchorId !== undefined
          ? { anchorId: resolvedAnchorId }
          : {}),
        kind: "unavailable",
        ...(annotation?.marginNote.trim()
          ? { marginNote: annotation.marginNote }
          : {}),
        ...(ocrText.length > 0 ? { ocrText } : {}),
        ...(annotation !== undefined
          ? { ocrProvenance: annotation.ocrProvenance }
          : {}),
      };
      if (page !== undefined && page.mimeType.startsWith("image/")) {
        const safeRaster =
          page.src.toLowerCase().startsWith("kveria-media://") ||
          /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(
            page.src,
          );
        if (safeRaster) {
          return {
            ...base,
            kind: "image",
            mimeType: page.mimeType,
            mediaUrl: page.src,
            ...(page.width !== undefined ? { imageWidth: page.width } : {}),
            ...(page.height !== undefined ? { imageHeight: page.height } : {}),
          };
        }
      }
      return {
        ...base,
        reason: "Preview unavailable until the visual document is loaded.",
      };
    },

    jumpToVisualAnchorUri: async (uri) => {
      const state = get();
      const t = getWorkbenchTranslations(state.locale);
      let parsed;
      try {
        parsed = parseKveriaAnchorUri(uri);
      } catch {
        set({ readerNotice: t.readerAnchorJumpFailed });
        return false;
      }
      if (state.readerDocId !== parsed.docId) {
        const bridge = getBridge();
        if (
          bridge?.readVisualDocument !== undefined &&
          state.activeVault !== null
        ) {
          await get().openReaderVisualDocument({ docId: parsed.docId });
        } else {
          await get().loadReaderAnnotations(parsed.docId, null);
        }
      }
      const current = get();
      const pageIndex = resolveReaderPageIndex(
        current.readerPages,
        parsed.pageOrEntry,
      );
      const merged = mergeAnnotationsIntoReaderAnchors(
        current.readerPages,
        current.readerAnchors,
        current.readerAnnotations,
      );
      const matchingAnchor =
        (parsed.anchorId !== undefined
          ? merged.find((item) => item.id === parsed.anchorId)
          : undefined) ??
        merged.find(
          (item) =>
            item.pageIndex === pageIndex &&
            visualBboxTupleMatches(item.bbox, parsed.normalizedBbox),
        );
      const bbox: NormalizedBbox = [
        parsed.normalizedBbox.x,
        parsed.normalizedBbox.y,
        parsed.normalizedBbox.width,
        parsed.normalizedBbox.height,
      ];
      set((prev) => {
        const maxPage = Math.max(0, prev.readerPages.length - 1);
        const nextLayout = ensurePanelVisible(prev.workspaceLayout, "reader");
        return {
          activeTabId: "reader",
          readerDocId: parsed.docId,
          readerCurrentPage: Math.max(0, Math.min(maxPage, pageIndex)),
          ...(matchingAnchor !== undefined
            ? { activeVisualAnchorId: matchingAnchor.id }
            : {}),
          readerPendingHighlight: {
            pageIndex: Math.max(0, Math.min(maxPage, pageIndex)),
            bbox,
          },
          workspaceLayout: nextLayout,
          layoutHistory: { ...prev.layoutHistory, present: nextLayout },
          readerNotice: null,
        };
      });
      return true;
    },
  };
}
