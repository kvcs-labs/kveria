import { describe, expect, test } from "bun:test";
import { buildKveriaAnchorUri } from "@kveria/core";
import {
  createWorkbenchStore,
  selectActiveAgentSession,
  selectActiveVault,
  selectAgentSessionSummary,
  selectHasDirtyNotes,
  selectNoteBuffer,
  type KveriaBridge,
  type WorkbenchHost,
} from "@kveria/workbench-state";

describe("@kveria/workbench-state portable package", () => {
  test("composes initial state and all domain action slices without host globals", async () => {
    const store = createWorkbenchStore({ isFirstLaunch: true, locale: "en" });
    const initial = store.getState();

    expect(initial.isFirstLaunch).toBe(true);
    expect(initial.profile).toBeNull();
    expect(initial.activeVault).toBeNull();
    expect(initial.hydrated).toBe(false);
    expect(initial.onboardingStep).toBe("locale");
    expect(typeof initial.updateAppearance).toBe("function");
    expect(typeof initial.saveNoteForPath).toBe("function");
    expect(typeof initial.projectVaultGraph).toBe("function");
    expect(typeof initial.openPtySession).toBe("function");
    expect(typeof initial.loadReaderDocument).toBe("function");
    expect(typeof initial.importDroppedEntries).toBe("function");
    expect(typeof initial.refreshPluginsFromBridge).toBe("function");
    expect(typeof initial.sendAgentPrompt).toBe("function");

    await initial.hydrateFromBridge();
    expect(store.getState().hydrated).toBe(true);

    store.getState().setSidebarOpen(false);
    store.getState().setInspectorOpen(false);
    expect(store.getState().sidebarOpen).toBe(false);
    expect(store.getState().inspectorOpen).toBe(false);
  });

  test("persists profile patches through the injected host boundary", async () => {
    const profilePatches: unknown[] = [];
    const host: WorkbenchHost = {
      persistProfilePatch: (patch) => {
        profilePatches.push(patch);
        return Promise.resolve();
      },
    };
    const store = createWorkbenchStore(
      { isFirstLaunch: false, locale: "en" },
      host,
    );

    store.getState().selectTheme("dark");
    await Promise.resolve();

    expect(store.getState().theme).toBe("dark");
    expect(store.getState().profile?.theme).toBe("dark");
    expect(profilePatches).toEqual([{ theme: "dark" }]);
  });

  test("routes bridge and clipboard side effects through injected host hooks", async () => {
    const copied: string[] = [];
    const bridge: KveriaBridge = {
      listCredentials: () =>
        Promise.resolve({
          entries: [
            {
              keyRef: "kveria.provider.default.local",
              profileId: "default",
              providerId: "local",
              label: "Local Provider",
              headerName: "Authorization",
              scheme: "Bearer",
              createdAt: "2026-12-19T00:00:00.000Z",
              updatedAt: "2026-12-19T00:00:00.000Z",
            },
          ],
        }),
    };
    const host: WorkbenchHost = {
      getBridge: () => bridge,
      writeClipboardText: (text) => {
        copied.push(text);
        return Promise.resolve();
      },
    };
    const store = createWorkbenchStore({ isFirstLaunch: false }, host);

    await store.getState().refreshCredentialRefs();
    expect(store.getState().credentialRefs).toEqual([
      {
        keyRef: "kveria.provider.default.local",
        profileId: "default",
        providerId: "local",
        label: "Local Provider",
        headerName: "Authorization",
        scheme: "Bearer",
        createdAt: "2026-12-19T00:00:00.000Z",
        updatedAt: "2026-12-19T00:00:00.000Z",
      },
    ]);

    const uri = buildKveriaAnchorUri({
      docId: "doc:package-test",
      pageOrEntry: "page-1",
      normalizedBbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
      anchorId: "anchor-package-test",
    });
    await store.getState().copyReaderAnchorLink(uri);
    expect(copied).toEqual([uri]);
    expect(store.getState().readerNotice).not.toBeNull();
  });

  test("selectors and note-buffer slice preserve state shapes", () => {
    const store = createWorkbenchStore({
      isFirstLaunch: false,
      locale: "en",
    });
    const state = store.getState();

    expect(selectActiveVault(state)).toBeNull();
    expect(selectNoteBuffer(state, "notes/example.md")).toBeUndefined();
    expect(selectHasDirtyNotes(state)).toBe(false);
    expect(selectActiveAgentSession(state).sessionId).toBe("sess-main");
    expect(selectAgentSessionSummary(state, "sess-main")?.title).toBe(
      "Primary Session",
    );

    state.setNoteBufferText("notes/example.md", "# First");
    expect(selectNoteBuffer(store.getState(), "notes/example.md")?.dirty).toBe(
      false,
    );
    state.setNoteBufferText("notes/example.md", "# Edited");
    const next = store.getState();
    expect(selectNoteBuffer(next, "notes/example.md")?.text).toBe("# Edited");
    expect(selectNoteBuffer(next, "notes/example.md")?.lastSavedText).toBe(
      "# First",
    );
    expect(selectNoteBuffer(next, "notes/example.md")?.dirty).toBe(true);
    expect(selectHasDirtyNotes(next)).toBe(true);
  });
});
