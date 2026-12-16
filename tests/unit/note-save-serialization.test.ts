import { afterEach, describe, expect, test } from "bun:test";
import { createWorkbenchStore } from "../../apps/desktop/src/store.ts";

const VAULT_ID = "vault-save-queue";
const NOTE_A = "/tmp/vault-save-queue/notes/a.md";
const NOTE_B = "/tmp/vault-save-queue/notes/b.md";
const INITIAL_A = "# A\n";
const INITIAL_B = "# B\n";
const INITIAL_A_SHA = "1".repeat(64);
const INITIAL_B_SHA = "2".repeat(64);

interface MockSaveNoteRequest {
  readonly vaultId?: string;
  readonly filePath: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly reconcile?: boolean;
}

interface MockSaveNoteResponse {
  readonly ok?: boolean;
  readonly conflict?: boolean;
  readonly code?: "SAVE_CONFLICT";
  readonly reason?: "hash_mismatch" | "file_missing";
  readonly vaultId: string;
  readonly filePath: string;
  readonly byteSize?: number;
  readonly sha256?: string;
  readonly currentSha256?: string | null;
  readonly diskExists?: boolean;
  readonly reconciled: boolean;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function successSaveResponse(
  request: MockSaveNoteRequest,
  sha256: string,
): MockSaveNoteResponse {
  return {
    ok: true,
    vaultId: VAULT_ID,
    filePath: request.filePath,
    byteSize: request.content.length,
    sha256,
    reconciled: true,
  };
}

function installMockBridge(
  saveNote: (request: MockSaveNoteRequest) => Promise<MockSaveNoteResponse>,
): void {
  const notes: Record<
    string,
    { readonly content: string; readonly sha256: string }
  > = {
    [NOTE_A]: { content: INITIAL_A, sha256: INITIAL_A_SHA },
    [NOTE_B]: { content: INITIAL_B, sha256: INITIAL_B_SHA },
  };
  (globalThis as { window?: unknown }).window = {
    kveria: {
      getProfile: () =>
        Promise.resolve({
          profile: {
            schemaVersion: 1,
            id: "default",
            locale: "en",
            theme: "dark",
            vimPreviewEnabled: false,
            recentVaultIds: [VAULT_ID],
            providers: [],
            keymapOverrides: {},
          },
          activeVault: {
            manifest: {
              schemaVersion: 1,
              id: VAULT_ID,
              name: "Save Race Vault",
              createdAt: "2026-12-15T08:00:00.000Z",
              relocationHint: "prompt",
              sources: [
                {
                  id: "notes",
                  label: "Notes",
                  rootUri: "./notes",
                  includeGlobs: ["**/*.md"],
                  excludeGlobs: [],
                },
              ],
            },
            manifestPath: "/tmp/vault-save-queue/vault.jsonc",
          },
          paths: { profilesDir: "/tmp/profiles" },
          isFirstLaunch: false,
        }),
      scanVaultTree: () =>
        Promise.resolve({
          vaultId: VAULT_ID,
          nodes: [
            {
              id: "node:notes:a.md",
              parentId: null,
              name: "a.md",
              path: NOTE_A,
              kind: "note",
              status: "synced",
              sourceRefId: "notes",
              documentText: INITIAL_A,
            },
            {
              id: "node:notes:b.md",
              parentId: null,
              name: "b.md",
              path: NOTE_B,
              kind: "note",
              status: "synced",
              sourceRefId: "notes",
              documentText: INITIAL_B,
            },
          ],
        }),
      readNote: (request: { readonly filePath: string }) => {
        const found = notes[request.filePath] ?? {
          content: "",
          sha256: "0".repeat(64),
        };
        return Promise.resolve({
          vaultId: VAULT_ID,
          filePath: request.filePath,
          content: found.content,
          byteSize: found.content.length,
          mtimeMs: 1,
          sha256: found.sha256,
        });
      },
      saveNote,
    },
  };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("Note save serialization and reconciliation (KVR-0084)", () => {
  test("serializes overlapping saves per path and preserves edits typed while a deferred save is in flight", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const pending: Array<Deferred<MockSaveNoteResponse>> = [];
    let activeSaves = 0;
    let maxActiveSaves = 0;
    installMockBridge((request) => {
      requests.push({ ...request });
      activeSaves += 1;
      maxActiveSaves = Math.max(maxActiveSaves, activeSaves);
      const deferred = createDeferred<MockSaveNoteResponse>();
      pending.push(deferred);
      return deferred.promise.finally(() => {
        activeSaves -= 1;
      });
    });
    const firstSha = "a".repeat(64);
    const secondSha = "b".repeat(64);

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    expect(store.getState().activeNotePath).toBe(NOTE_A);

    store.getState().setActiveDocumentText("# First edit\n");
    const firstSave = store.getState().saveActiveNote();
    expect(store.getState().savingNote).toBe(true);
    await Promise.resolve();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      vaultId: VAULT_ID,
      filePath: NOTE_A,
      content: "# First edit\n",
      expectedSha256: INITIAL_A_SHA,
      reconcile: true,
    });
    expect(maxActiveSaves).toBe(1);

    store.getState().setActiveDocumentText("# Second edit\n");
    const secondSave = store.getState().saveActiveNote();
    await Promise.resolve();
    expect(requests).toHaveLength(1);
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Second edit\n",
      lastSavedText: INITIAL_A,
      dirty: true,
    });

    pending[0]!.resolve(successSaveResponse(requests[0]!, firstSha));
    expect(await firstSave).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      vaultId: VAULT_ID,
      filePath: NOTE_A,
      content: "# Second edit\n",
      expectedSha256: firstSha,
      reconcile: true,
    });
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Second edit\n",
      lastSavedText: "# First edit\n",
      dirty: true,
      lastSavedSha256: firstSha,
    });
    expect(store.getState().activeDocumentText).toBe("# Second edit\n");
    expect(store.getState().lastSavedDocumentText).toBe("# First edit\n");
    expect(store.getState().noteDirty).toBe(true);
    expect(store.getState().savingNote).toBe(true);

    pending[1]!.resolve(successSaveResponse(requests[1]!, secondSha));
    expect(await secondSave).toBe(true);
    expect(requests).toHaveLength(2);
    expect(maxActiveSaves).toBe(1);
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Second edit\n",
      lastSavedText: "# Second edit\n",
      dirty: false,
      lastSavedSha256: secondSha,
    });
    expect(
      store.getState().noteBuffersByPath[NOTE_A]?.externalConflict,
    ).toBeUndefined();
    expect(store.getState().noteDirty).toBe(false);
    expect(store.getState().savingNote).toBe(false);
    expect(store.getState().recoveryError).toBeNull();
  });

  test("coalesces rapid double-save on the same text without duplicate IPC or a spurious conflict", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const pending: Array<Deferred<MockSaveNoteResponse>> = [];
    let saveCalls = 0;
    const savedSha = "c".repeat(64);
    installMockBridge((request) => {
      requests.push({ ...request });
      saveCalls += 1;
      if (saveCalls > 1) {
        return Promise.resolve({
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "hash_mismatch",
          vaultId: VAULT_ID,
          filePath: request.filePath,
          currentSha256: savedSha,
          diskExists: true,
          reconciled: false,
        });
      }
      const deferred = createDeferred<MockSaveNoteResponse>();
      pending.push(deferred);
      return deferred.promise;
    });

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    store.getState().setActiveDocumentText("# Rapid save\n");
    const firstSave = store.getState().saveActiveNote();
    const secondSave = store.getState().saveActiveNote();

    expect(requests).toHaveLength(1);
    expect(store.getState().savingNote).toBe(true);
    pending[0]!.resolve(successSaveResponse(requests[0]!, savedSha));
    expect(await firstSave).toBe(true);
    expect(await secondSave).toBe(true);
    expect(requests).toHaveLength(1);
    expect(saveCalls).toBe(1);
    expect(
      store.getState().noteBuffersByPath[NOTE_A]?.externalConflict,
    ).toBeUndefined();
    expect(store.getState().recoveryError).toBeNull();
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Rapid save\n",
      lastSavedText: "# Rapid save\n",
      dirty: false,
      lastSavedSha256: savedSha,
    });
    expect(store.getState().savingNote).toBe(false);
  });

  test("drops self-caused save conflicts whose currentSha256 matches the just-completed own save", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const savedSha = "d".repeat(64);
    let saveCalls = 0;
    installMockBridge((request) => {
      requests.push({ ...request });
      saveCalls += 1;
      if (saveCalls === 1) {
        return Promise.resolve(successSaveResponse(request, savedSha));
      }
      return Promise.resolve({
        ok: false,
        conflict: true,
        code: "SAVE_CONFLICT",
        reason: "hash_mismatch",
        vaultId: VAULT_ID,
        filePath: request.filePath,
        currentSha256: savedSha,
        diskExists: true,
        reconciled: false,
      });
    });

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    store.getState().setActiveDocumentText("# Own saved\n");
    expect(await store.getState().saveActiveNote()).toBe(true);
    expect(store.getState().noteBuffersByPath[NOTE_A]?.lastSavedSha256).toBe(
      savedSha,
    );

    expect(await store.getState().saveActiveNote()).toBe(true);
    expect(requests).toHaveLength(2);
    expect(store.getState().recoveryError).toBeNull();
    expect(
      store.getState().noteBuffersByPath[NOTE_A]?.externalConflict,
    ).toBeUndefined();
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Own saved\n",
      lastSavedText: "# Own saved\n",
      dirty: false,
      lastSavedSha256: savedSha,
    });
    expect(store.getState().noteDirty).toBe(false);
    expect(store.getState().savingNote).toBe(false);
  });

  test("retries a self-caused conflict with newer content instead of surfacing a banner", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const firstSha = "e".repeat(64);
    const secondSha = "f".repeat(64);
    let saveCalls = 0;
    installMockBridge((request) => {
      requests.push({ ...request });
      saveCalls += 1;
      if (saveCalls === 1) {
        return Promise.resolve(successSaveResponse(request, firstSha));
      }
      if (saveCalls === 2) {
        return Promise.resolve({
          ok: false,
          conflict: true,
          code: "SAVE_CONFLICT",
          reason: "hash_mismatch",
          vaultId: VAULT_ID,
          filePath: request.filePath,
          currentSha256: firstSha,
          diskExists: true,
          reconciled: false,
        });
      }
      return Promise.resolve(successSaveResponse(request, secondSha));
    });

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    store.getState().setActiveDocumentText("# First saved\n");
    expect(await store.getState().saveActiveNote()).toBe(true);

    store.getState().setActiveDocumentText("# Newer saved\n");
    expect(await store.getState().saveActiveNote()).toBe(true);
    expect(requests).toHaveLength(3);
    expect(requests[2]).toEqual({
      vaultId: VAULT_ID,
      filePath: NOTE_A,
      content: "# Newer saved\n",
      expectedSha256: firstSha,
      reconcile: true,
    });
    expect(store.getState().recoveryError).toBeNull();
    expect(
      store.getState().noteBuffersByPath[NOTE_A]?.externalConflict,
    ).toBeUndefined();
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Newer saved\n",
      lastSavedText: "# Newer saved\n",
      dirty: false,
      lastSavedSha256: secondSha,
    });
    expect(store.getState().noteDirty).toBe(false);
    expect(store.getState().savingNote).toBe(false);
  });

  test("keeps the save queue usable after an in-flight save rejects", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const retrySha = "9".repeat(64);
    let saveCalls = 0;
    installMockBridge((request) => {
      requests.push({ ...request });
      saveCalls += 1;
      if (saveCalls === 1) {
        return Promise.reject(new Error("disk full"));
      }
      return Promise.resolve(successSaveResponse(request, retrySha));
    });

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    store.getState().setActiveDocumentText("# Retry payload\n");
    expect(await store.getState().saveActiveNote()).toBe(false);
    expect(requests).toHaveLength(1);
    expect(store.getState().savingNote).toBe(false);
    expect(store.getState().recoveryError).not.toBeNull();
    expect(store.getState().noteBuffersByPath[NOTE_A]?.dirty).toBe(true);

    expect(await store.getState().saveActiveNote()).toBe(true);
    expect(requests).toHaveLength(2);
    expect(store.getState().savingNote).toBe(false);
    expect(store.getState().recoveryError).toBeNull();
    expect(store.getState().noteBuffersByPath[NOTE_A]).toMatchObject({
      text: "# Retry payload\n",
      lastSavedText: "# Retry payload\n",
      dirty: false,
      lastSavedSha256: retrySha,
    });
  });

  test("tracks in-flight saves per path so distinct notes save concurrently", async () => {
    const requests: MockSaveNoteRequest[] = [];
    const pendingByPath = new Map<string, Deferred<MockSaveNoteResponse>>();
    installMockBridge((request) => {
      requests.push({ ...request });
      const deferred = createDeferred<MockSaveNoteResponse>();
      pendingByPath.set(request.filePath, deferred);
      return deferred.promise;
    });

    const store = createWorkbenchStore({ isFirstLaunch: false });
    await store.getState().hydrateFromBridge();
    store.getState().setNoteBufferText(NOTE_A, "# A edit\n");
    store.getState().setNoteBufferText(NOTE_B, "# B edit\n");

    const saveA = store.getState().saveNoteForPath(NOTE_A);
    const saveB = store.getState().saveNoteForPath(NOTE_B);
    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.filePath)).toEqual([
      NOTE_A,
      NOTE_B,
    ]);
    expect(store.getState().savingNote).toBe(true);

    pendingByPath
      .get(NOTE_A)!
      .resolve(successSaveResponse(requests[0]!, "3".repeat(64)));
    expect(await saveA).toBe(true);
    expect(store.getState().savingNote).toBe(true);
    expect(store.getState().noteBuffersByPath[NOTE_A]?.dirty).toBe(false);
    expect(store.getState().noteBuffersByPath[NOTE_B]?.dirty).toBe(true);

    pendingByPath
      .get(NOTE_B)!
      .resolve(successSaveResponse(requests[1]!, "4".repeat(64)));
    expect(await saveB).toBe(true);
    expect(store.getState().savingNote).toBe(false);
    expect(store.getState().noteBuffersByPath[NOTE_B]?.dirty).toBe(false);
  });
});
