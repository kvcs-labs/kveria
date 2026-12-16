import { useState } from "react";
import {
  DEFAULT_PROFILE_AVATAR,
  createTranslator,
  type LocaleId,
  type ThemeMode,
} from "@kveria/core";
import type { OnboardingStep, WorkbenchState } from "./store.ts";
import {
  EmojiAvatarPicker,
  ProfileAvatarBadge,
} from "./workbench/EmojiAvatarPicker.tsx";
import { getWorkbenchTranslations } from "./workbench/i18n.ts";
import { IconCheck, IconFolderOpen } from "./workbench/Icons.tsx";
import { getKveriaBridge } from "./workbench/types.ts";

/** Props accepted by `OnboardingWizard`. */
export interface OnboardingWizardProps {
  readonly state: WorkbenchState;
}

const STEP_SEQUENCE: readonly OnboardingStep[] = [
  "locale",
  "theme",
  "vault-tour",
  "finish",
] as const;

/**
 * Zero-config first-launch setup wizard guiding the user through language
 * selection, theme selection, Vault concepts, and Default Profile initialization
 * with Material Design 3 expressive selection cards and Electron folder picker.
 *
 * @param props Current Zustand workbench state snapshot.
 * @returns Accessible onboarding dialog surface.
 */
export function OnboardingWizard({
  props,
}: {
  readonly props: OnboardingWizardProps;
}) {
  const { state } = props;
  const t = createTranslator(state.locale);
  const uxT = getWorkbenchTranslations(state.locale);
  const [manualVaultDirOpen, setManualVaultDirOpen] = useState(false);
  const [manualVaultDirInput, setManualVaultDirInput] = useState(
    state.onboardingSelectedVaultDir ?? "",
  );

  const currentIdx = STEP_SEQUENCE.indexOf(state.onboardingStep);
  const prevStep = STEP_SEQUENCE[Math.max(0, currentIdx - 1)] ?? "locale";
  const nextStep =
    STEP_SEQUENCE[Math.min(STEP_SEQUENCE.length - 1, currentIdx + 1)] ??
    "finish";

  const locales: readonly { readonly id: LocaleId; readonly label: string }[] =
    [
      { id: "en", label: t("onboardingLanguageEnLabel") },
      { id: "zh-CN", label: t("onboardingLanguageZhCnLabel") },
    ];

  const themes: readonly { readonly id: ThemeMode; readonly label: string }[] =
    [
      { id: "system", label: t("onboardingThemeSystem") },
      { id: "light", label: t("onboardingThemeLight") },
      { id: "dark", label: t("onboardingThemeDark") },
      { id: "obsidian", label: t("onboardingThemeObsidian") },
      { id: "midnight", label: t("onboardingThemeMidnight") },
      { id: "sepia", label: t("onboardingThemeSepia") },
      { id: "rose", label: t("onboardingThemeRose") },
    ];

  const handleBrowseFolder = async (): Promise<void> => {
    const picked = await state.browseOnboardingVaultFolder();
    if (picked !== null) {
      setManualVaultDirInput(picked);
      setManualVaultDirOpen(false);
      return;
    }
    const bridgeAvailable = getKveriaBridge()?.openDialogPath !== undefined;
    if (!bridgeAvailable) {
      setManualVaultDirOpen((prev) => !prev);
    }
  };

  return (
    <dialog
      open
      aria-label={t("onboardingDialogLabel")}
      data-testid="kveria-onboarding-dialog"
      className="kveria-onboarding-dialog kveria-card mx-auto my-6 flex h-[34rem] max-h-[calc(100vh-3rem)] w-full max-w-2xl flex-col overflow-hidden p-0"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header
        className="flex shrink-0 items-center justify-between border-b px-6 py-4"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <span className="inline-flex items-center gap-2 text-sm font-semibold">
          <ProfileAvatarBadge avatar={state.avatar} size="md" />
          <span>{t("appTitle")}</span>
        </span>
        <span
          className="kveria-pill-chip text-xs font-medium"
          style={{ color: "var(--text-muted)" }}
        >
          {currentIdx + 1} / {STEP_SEQUENCE.length}
        </span>
      </header>

      <div
        data-testid="kveria-onboarding-body"
        className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
      >
        {state.onboardingStep === "locale" && (
          <section className="space-y-4">
            <h1 className="text-xl font-bold">
              {t("onboardingStepLanguageTitle")}
            </h1>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {t("onboardingStepLanguageBody")}
            </p>
            <div className="grid grid-cols-2 gap-3" role="radiogroup">
              {locales.map((item) => {
                const selected = state.locale === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => state.selectLocale(item.id)}
                    className="kveria-choice-card px-4 py-3 text-left text-sm font-medium"
                  >
                    <span>{item.label}</span>
                    {selected && (
                      <span className="inline-flex shrink-0">
                        <IconCheck size={16} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {state.onboardingStep === "theme" && (
          <section className="space-y-4">
            <h1 className="text-xl font-bold">
              {t("onboardingStepThemeTitle")}
            </h1>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {t("onboardingStepThemeBody")}
            </p>
            <div className="grid grid-cols-3 gap-3" role="radiogroup">
              {themes.map((item) => {
                const selected = state.theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => state.selectTheme(item.id)}
                    className="kveria-choice-card px-3.5 py-2.5 text-sm font-medium"
                  >
                    <span>{item.label}</span>
                    {selected && (
                      <span className="inline-flex shrink-0">
                        <IconCheck size={15} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 pt-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <ProfileAvatarBadge avatar={state.avatar} size="sm" />
                <span>{uxT.profileAvatarSectionLabel}</span>
              </div>
              <EmojiAvatarPicker
                locale={state.locale}
                mode="avatar"
                selectedEmoji={
                  state.avatar.kind === "emoji" ? state.avatar.value : undefined
                }
                selectedImageDataUrl={
                  state.avatar.kind === "image" ? state.avatar.value : undefined
                }
                initialsValue={
                  state.avatar.kind === "initials" ? state.avatar.value : "KV"
                }
                accentSeed={state.avatar.accentSeed ?? "indigo"}
                onSelectEmoji={(emoji) =>
                  state.updateAvatar({
                    kind: "emoji",
                    value: emoji,
                    accentSeed: state.avatar.accentSeed ?? "indigo",
                  })
                }
                onSelectImage={(dataUrl) =>
                  state.updateAvatar({
                    kind: "image",
                    value: dataUrl,
                    accentSeed: state.avatar.accentSeed ?? "indigo",
                  })
                }
                onChangeInitials={(initials) =>
                  state.updateAvatar({
                    kind: "initials",
                    value: initials.trim().length > 0 ? initials : "KV",
                    accentSeed: state.avatar.accentSeed ?? "indigo",
                  })
                }
                onSelectAccent={(accent) =>
                  state.updateAvatar({
                    ...state.avatar,
                    accentSeed: accent === "default" ? "indigo" : accent,
                  })
                }
                onReset={() =>
                  state.updateAvatar({ ...DEFAULT_PROFILE_AVATAR })
                }
              />
            </div>
          </section>
        )}

        {state.onboardingStep === "vault-tour" && (
          <section className="space-y-3">
            <h1 className="text-xl font-bold">
              {t("onboardingStepVaultTourTitle")}
            </h1>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {t("onboardingStepVaultTourBody")}
            </p>
            <ul className="list-disc space-y-2 pl-5 text-sm">
              <li>{t("onboardingVaultBulletCentralized")}</li>
              <li>{t("onboardingVaultBulletEvidence")}</li>
              <li>{t("onboardingVaultBulletSandbox")}</li>
            </ul>
          </section>
        )}

        {state.onboardingStep === "finish" && (
          <section className="space-y-4">
            <h1 className="text-xl font-bold">
              {t("onboardingStepFinishTitle")}
            </h1>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              {t("onboardingStepFinishBody")}
            </p>

            <div
              className="space-y-2 rounded-xl border p-3 text-xs"
              style={{
                backgroundColor: "var(--surface-panel)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="kveria-onboarding-browse-folder"
                  onClick={() => {
                    void handleBrowseFolder();
                  }}
                  className="kveria-btn kveria-btn-tonal px-3 py-1.5 text-xs font-medium"
                >
                  <IconFolderOpen size={14} />
                  <span>{uxT.onboardingBrowseFolderButton}</span>
                </button>
                {state.onboardingSelectedVaultDir !== null && (
                  <span
                    data-testid="kveria-onboarding-selected-folder"
                    className="truncate font-mono text-[11px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {uxT.onboardingSelectedFolderLabel}:{" "}
                    {state.onboardingSelectedVaultDir}
                  </span>
                )}
              </div>

              {manualVaultDirOpen && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <label
                    htmlFor="kveria-onboarding-folder-input"
                    className="sr-only"
                  >
                    {uxT.onboardingSelectedFolderLabel}
                  </label>
                  <input
                    id="kveria-onboarding-folder-input"
                    type="text"
                    value={manualVaultDirInput}
                    onChange={(event) => {
                      const val = event.target.value;
                      setManualVaultDirInput(val);
                      state.setOnboardingSelectedVaultDir(
                        val.trim().length > 0 ? val.trim() : null,
                      );
                    }}
                    placeholder="$KVERIA_VAULT_PATH/my-vault"
                    className="min-h-7 flex-1 rounded-lg border px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor: "var(--surface-canvas)",
                      borderColor: "var(--border-subtle)",
                    }}
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  state.completeOnboarding({ createQuickstart: false })
                }
                className="kveria-btn px-4 py-2 text-sm font-medium"
              >
                {t("onboardingStartEmpty")}
              </button>
              <button
                type="button"
                onClick={() =>
                  state.completeOnboarding({
                    createQuickstart: true,
                    ...(state.onboardingSelectedVaultDir !== null
                      ? { vaultRootUri: state.onboardingSelectedVaultDir }
                      : {}),
                  })
                }
                className="kveria-btn kveria-btn-primary px-5 py-2 text-sm font-semibold"
              >
                {t("onboardingCreateQuickstartVault")}
              </button>
            </div>
          </section>
        )}
      </div>

      <footer
        data-testid="kveria-onboarding-footer"
        className="flex shrink-0 items-center justify-between border-t px-6 py-4"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <button
          type="button"
          disabled={currentIdx === 0}
          onClick={() => state.setOnboardingStep(prevStep)}
          className="kveria-btn px-3.5 py-1.5 text-sm disabled:opacity-50"
        >
          {t("onboardingBackButton")}
        </button>
        {state.onboardingStep !== "finish" && (
          <button
            type="button"
            onClick={() => state.setOnboardingStep(nextStep)}
            className="kveria-btn kveria-btn-primary px-5 py-1.5 text-sm font-semibold"
          >
            {t("onboardingNextButton")}
          </button>
        )}
      </footer>
    </dialog>
  );
}
