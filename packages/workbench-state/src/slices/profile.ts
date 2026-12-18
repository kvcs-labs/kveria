import type { VaultFileGroup, VaultItemCustomization } from "@kveria/core";
import type { WorkbenchSliceContext } from "../runtime/context.ts";
import type { WorkbenchState } from "../store-types.ts";

type ProfileSlice = Pick<
  WorkbenchState,
  | "updateAvatar"
  | "setExplorerViewMode"
  | "updateItemCustomization"
  | "createFileGroup"
  | "toggleFileGroupCollapsed"
  | "toggleFileGroupMembership"
  | "deleteFileGroup"
>;

/**
 * Manages profile avatar, explorer view mode, item customizations, and file group actions.
 *
 * @param ctx Shared workbench slice context bound to the store runtime.
 * @returns Portable workbench state actions for this slice.
 */
export function createProfileSlice(ctx: WorkbenchSliceContext): ProfileSlice {
  const { get, persistProfilePatchSafely, set } = ctx;
  return {
    updateAvatar: (nextAvatar) => {
      const state = get();
      set({
        avatar: nextAvatar,
        ...(state.profile !== null
          ? { profile: { ...state.profile, avatar: nextAvatar } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ avatar: nextAvatar });
      }
    },

    setExplorerViewMode: (mode) => {
      const state = get();
      set({
        explorerViewMode: mode,
        ...(state.profile !== null
          ? { profile: { ...state.profile, explorerViewMode: mode } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ explorerViewMode: mode });
      }
    },

    updateItemCustomization: (itemPath, next) => {
      const cleanPath = itemPath.trim();
      if (
        cleanPath.length === 0 ||
        cleanPath === "__proto__" ||
        cleanPath === "constructor" ||
        cleanPath === "prototype"
      ) {
        return;
      }
      const state = get();
      const updatedMap: Record<string, VaultItemCustomization> = {
        ...state.itemCustomizations,
      };
      if (next === null) {
        delete updatedMap[cleanPath];
      } else {
        updatedMap[cleanPath] = next;
      }
      set({
        itemCustomizations: updatedMap,
        ...(state.profile !== null
          ? {
              profile: {
                ...state.profile,
                itemCustomizations: updatedMap,
              },
            }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ itemCustomizations: updatedMap });
      }
    },

    createFileGroup: ({ name, colorToken, iconEmoji }) => {
      const state = get();
      const baseSlug = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      let candidateId = baseSlug.length > 0 ? baseSlug.slice(0, 48) : "group";
      const existingIds = new Set(state.fileGroups.map((g) => g.id));
      let suffix = 2;
      while (existingIds.has(candidateId)) {
        const prefix = (baseSlug.length > 0 ? baseSlug : "group").slice(0, 48);
        candidateId = `${prefix}-${suffix}`;
        suffix += 1;
      }
      const cleanEmoji = iconEmoji?.trim();
      const created: VaultFileGroup = {
        id: candidateId,
        name: name.trim(),
        colorToken,
        ...(cleanEmoji !== undefined && cleanEmoji.length > 0
          ? { iconEmoji: cleanEmoji }
          : {}),
        collapsed: false,
        memberPaths: [],
      };
      const nextGroups = [...state.fileGroups, created];
      set({
        fileGroups: nextGroups,
        activeFileGroupId: created.id,
        ...(state.profile !== null
          ? { profile: { ...state.profile, fileGroups: nextGroups } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ fileGroups: nextGroups });
      }
      return created;
    },

    toggleFileGroupCollapsed: (groupId) => {
      const state = get();
      const nextGroups = state.fileGroups.map((group) =>
        group.id === groupId
          ? { ...group, collapsed: !(group.collapsed ?? false) }
          : group,
      );
      set({
        fileGroups: nextGroups,
        ...(state.profile !== null
          ? { profile: { ...state.profile, fileGroups: nextGroups } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ fileGroups: nextGroups });
      }
    },

    toggleFileGroupMembership: (groupId, itemPath) => {
      const cleanPath = itemPath.trim();
      if (cleanPath.length === 0) {
        return;
      }
      const state = get();
      const nextGroups = state.fileGroups.map((group) => {
        if (group.id !== groupId) {
          return group;
        }
        const exists = group.memberPaths.includes(cleanPath);
        const nextMembers = exists
          ? group.memberPaths.filter((p) => p !== cleanPath)
          : [...group.memberPaths, cleanPath];
        return {
          ...group,
          memberPaths: nextMembers,
        };
      });
      set({
        fileGroups: nextGroups,
        ...(state.profile !== null
          ? { profile: { ...state.profile, fileGroups: nextGroups } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ fileGroups: nextGroups });
      }
    },

    deleteFileGroup: (groupId) => {
      const state = get();
      const nextGroups = state.fileGroups.filter(
        (group) => group.id !== groupId,
      );
      set({
        fileGroups: nextGroups,
        ...(state.activeFileGroupId === groupId
          ? { activeFileGroupId: null }
          : {}),
        ...(state.profile !== null
          ? { profile: { ...state.profile, fileGroups: nextGroups } }
          : {}),
      });
      if (state.profile !== null) {
        persistProfilePatchSafely({ fileGroups: nextGroups });
      }
    },
  };
}
