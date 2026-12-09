import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  createDefaultProfile,
  createQuickstartVaultManifest,
  verifyVimActivationCommand,
  type LocaleId,
  type ProfileConfig,
  type ThemeMode,
  type VaultManifest,
} from "@kveria/core";
import type { K5CitationSpan } from "./editor/index.ts";
import {
  DEMO_READER_ANCHORS,
  DEMO_READER_PAGES,
  clampZoomPercent,
  type ReaderPageItem,
  type ReaderVisualAnchor,
  type ReadingDirection,
  type VisualBookmark,
} from "./reader/index.ts";

/** Default starter Markdown buffer displayed in the Knowledge View editor. */
export const DEFAULT_WORKBENCH_DOCUMENT = [
  "# Quickstart Knowledge Note",
  "",
  "Kveria preserves **exact UTF-8 offsets** for *KVCS K-5* `quoteSha256` citations.",
  "",
  "> Evidence-first retrieval grounds every summary in [Kveria](https://kveria.com).",
  "",
  "- [ ] Verify K-5 citation span offsets",
  "- [x] Keep Vim preview opt-in (:vim on)",
].join("\n");

/** Four explicit steps of zero-config first-launch onboarding. */
export type OnboardingStep = "locale" | "theme" | "vault-tour" | "finish";

/** Top-level workspace tabs rendered inside the Kveria workbench shell. */
export type WorkbenchTabId = "notes" | "reader" | "evidence" | "agents";

/** Complete UI and workspace state managed by Zustand. */
export interface WorkbenchState {
  readonly isFirstLaunch: boolean;
  readonly onboardingStep: OnboardingStep;
  readonly locale: LocaleId;
  readonly theme: ThemeMode;
  readonly profileDir: string;
  readonly profile: ProfileConfig | null;
  readonly activeVault: VaultManifest | null;
  readonly activeTabId: WorkbenchTabId;
  readonly activeDocumentText: string;
  readonly livePreviewEnabled: boolean;
  readonly cursorUtf8Offset: number;
  readonly activeCitationSpan: K5CitationSpan | null;
  readonly vimPreviewEnabled: boolean;
  readonly lastVimError: string | null;
  readonly agentTerminalOpen: boolean;
  readonly groundedCardCount: number;
  readonly readerPages: readonly ReaderPageItem[];
  readonly readerAnchors: readonly ReaderVisualAnchor[];
  readonly readerBookmarks: readonly VisualBookmark[];
  readonly readerCurrentPage: number;
  readonly readerZoomPercent: number;
  readonly readerDirection: ReadingDirection;
  readonly readerTwoPageSpread: boolean;
  readonly activeVisualAnchorId: string | null;
  readonly readerErrorMessage: string | null;
  selectLocale: (locale: LocaleId) => void;
  selectTheme: (theme: ThemeMode) => void;
  setOnboardingStep: (step: OnboardingStep) => void;
  completeOnboarding: (options: {
    readonly createQuickstart: boolean;
    readonly vaultRootUri?: string;
  }) => void;
  setActiveTab: (tab: WorkbenchTabId) => void;
  setActiveDocumentText: (text: string) => void;
  setLivePreviewEnabled: (enabled: boolean) => void;
  toggleLivePreview: () => void;
  setCursorUtf8Offset: (offset: number) => void;
  setActiveCitationSpan: (span: K5CitationSpan | null) => void;
  openQuickstartVault: (vaultRootUri?: string) => void;
  enableVimPreviewWithCommand: (command: string) => boolean;
  setVimPreviewEnabled: (enabled: boolean) => void;
  toggleAgentTerminal: () => void;
  setReaderCurrentPage: (pageIndex: number) => void;
  setReaderZoomPercent: (zoomPercent: number) => void;
  setReaderDirection: (direction: ReadingDirection) => void;
  setReaderTwoPageSpread: (twoPageSpread: boolean) => void;
  setActiveVisualAnchorId: (anchorId: string | null) => void;
  addVisualBookmark: (bookmark?: Partial<VisualBookmark>) => VisualBookmark;
  removeVisualBookmark: (bookmarkId: string) => void;
  jumpToVisualBookmark: (bookmarkId: string) => void;
  loadReaderDocument: (
    pages: readonly ReaderPageItem[],
    options?: {
      readonly anchors?: readonly ReaderVisualAnchor[];
      readonly readingDirection?: ReadingDirection;
      readonly errorMessage?: string | null;
    },
  ) => void;
}

/** Initialization options accepted when instantiating a desktop store. */
export interface WorkbenchStoreOptions {
  readonly isFirstLaunch?: boolean;
  readonly locale?: LocaleId;
  readonly theme?: ThemeMode;
  readonly profileDir?: string;
  readonly groundedCardCount?: number;
  readonly activeDocumentText?: string;
  readonly livePreviewEnabled?: boolean;
  readonly activeCitationSpan?: K5CitationSpan | null;
  readonly activeTabId?: WorkbenchTabId;
  readonly readerPages?: readonly ReaderPageItem[];
  readonly readerAnchors?: readonly ReaderVisualAnchor[];
  readonly readerDirection?: ReadingDirection;
}

/**
 * Creates an isolated Zustand store instance for Kveria desktop UI and tests.
 * Zero-config first launch starts with `profile: null` and `activeVault: null`
 * until the user finishes onboarding.
 *
 * @param initial Initial overrides useful for testing or session restore.
 * @returns Zustand vanilla `StoreApi<WorkbenchState>` instance.
 */
export function createWorkbenchStore(
  initial: WorkbenchStoreOptions = {},
): StoreApi<WorkbenchState> {
  const isFirstLaunch = initial.isFirstLaunch ?? true;
  const locale = initial.locale ?? "en";
  const theme = initial.theme ?? "system";
  const profileDir =
    initial.profileDir ?? "$KVERIA_CONFIG_PATH/profiles/default";

  return createStore<WorkbenchState>((set, get) => ({
    isFirstLaunch,
    onboardingStep: "locale",
    locale,
    theme,
    profileDir,
    profile: isFirstLaunch ? null : createDefaultProfile({ locale, theme }),
    activeVault: null,
    activeTabId: initial.activeTabId ?? "notes",
    activeDocumentText:
      initial.activeDocumentText ?? DEFAULT_WORKBENCH_DOCUMENT,
    livePreviewEnabled: initial.livePreviewEnabled ?? true,
    cursorUtf8Offset: 0,
    activeCitationSpan: initial.activeCitationSpan ?? null,
    vimPreviewEnabled: false,
    lastVimError: null,
    agentTerminalOpen: false,
    groundedCardCount: initial.groundedCardCount ?? 0,
    readerPages: initial.readerPages ?? DEMO_READER_PAGES,
    readerAnchors: initial.readerAnchors ?? DEMO_READER_ANCHORS,
    readerBookmarks: [],
    readerCurrentPage: 0,
    readerZoomPercent: 100,
    readerDirection: initial.readerDirection ?? "rtl",
    readerTwoPageSpread: false,
    activeVisualAnchorId:
      (initial.readerAnchors ?? DEMO_READER_ANCHORS)[0]?.id ?? null,
    readerErrorMessage: null,

    selectLocale: (nextLocale) => {
      set({ locale: nextLocale });
    },

    selectTheme: (nextTheme) => {
      set({ theme: nextTheme });
    },

    setOnboardingStep: (step) => {
      set({ onboardingStep: step });
    },

    completeOnboarding: ({ createQuickstart, vaultRootUri }) => {
      const state = get();
      const profile = createDefaultProfile({
        locale: state.locale,
        theme: state.theme,
      });
      const activeVault = createQuickstart
        ? createQuickstartVaultManifest(
            "Quickstart Vault",
            vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart",
          )
        : null;
      set({
        isFirstLaunch: false,
        onboardingStep: "finish",
        profile,
        activeVault,
      });
    },

    setActiveTab: (tab) => {
      set({ activeTabId: tab });
    },

    setActiveDocumentText: (text) => {
      set({ activeDocumentText: text });
    },

    setLivePreviewEnabled: (enabled) => {
      set({ livePreviewEnabled: enabled });
    },

    toggleLivePreview: () => {
      set((prev) => ({ livePreviewEnabled: !prev.livePreviewEnabled }));
    },

    setCursorUtf8Offset: (offset) => {
      set({ cursorUtf8Offset: offset });
    },

    setActiveCitationSpan: (span) => {
      set({ activeCitationSpan: span });
    },

    openQuickstartVault: (vaultRootUri) => {
      set({
        activeVault: createQuickstartVaultManifest(
          "Quickstart Vault",
          vaultRootUri ?? "$KVERIA_VAULT_PATH/quickstart",
        ),
      });
    },

    enableVimPreviewWithCommand: (command) => {
      const parsed = verifyVimActivationCommand(command);
      if (!parsed.accepted || parsed.enableVim === undefined) {
        set({ lastVimError: command });
        return false;
      }
      set({
        vimPreviewEnabled: parsed.enableVim,
        lastVimError: null,
      });
      return true;
    },

    setVimPreviewEnabled: (enabled) => {
      set({
        vimPreviewEnabled: enabled,
        lastVimError: null,
      });
    },

    toggleAgentTerminal: () => {
      set((prev) => ({ agentTerminalOpen: !prev.agentTerminalOpen }));
    },

    setReaderCurrentPage: (pageIndex) => {
      const state = get();
      const maxIndex = Math.max(0, state.readerPages.length - 1);
      const safePage = Number.isFinite(pageIndex)
        ? Math.max(0, Math.min(maxIndex, Math.trunc(pageIndex)))
        : 0;
      set({ readerCurrentPage: safePage });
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

    setActiveVisualAnchorId: (anchorId) => {
      const state = get();
      const target =
        anchorId === null
          ? null
          : (state.readerAnchors.find((item) => item.id === anchorId) ?? null);
      set({
        activeVisualAnchorId: anchorId,
        ...(target !== null ? { readerCurrentPage: target.pageIndex } : {}),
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
      set((prev) => ({
        readerPages: pages,
        readerAnchors: anchors,
        readerCurrentPage: 0,
        readerDirection: options.readingDirection ?? prev.readerDirection,
        activeVisualAnchorId: anchors[0]?.id ?? null,
        readerErrorMessage: options.errorMessage ?? null,
      }));
    },
  }));
}

/** Shared singleton store used by the browser/Electron renderer entry point. */
export const workbenchStore = createWorkbenchStore();

/** React hook selecting slices from a `StoreApi<WorkbenchState>`. */
export function useWorkbenchSlice<T>(
  store: StoreApi<WorkbenchState>,
  selector: (state: WorkbenchState) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
