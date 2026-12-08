import { createTranslator, type LocaleId, type ThemeMode } from "@kveria/core";
import type { OnboardingStep, WorkbenchState } from "./store.ts";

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
 * selection, theme selection, Vault concepts, and Default Profile initialization.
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
    ];

  return (
    <dialog
      open
      aria-label={t("onboardingDialogLabel")}
      className="mx-auto my-8 w-full max-w-2xl rounded-xl border p-6 shadow-lg"
      style={{
        backgroundColor: "var(--surface-elevated)",
        borderColor: "var(--border-subtle)",
        color: "var(--text-primary)",
      }}
    >
      <header className="mb-4 flex items-center justify-between">
        <span className="text-sm font-semibold">{t("appTitle")}</span>
        <span className="text-xs" style={{ color: "var(--text-muted)" }}>
          {currentIdx + 1} / {STEP_SEQUENCE.length}
        </span>
      </header>

      {state.onboardingStep === "locale" && (
        <section className="space-y-4">
          <h1 className="text-xl font-bold">
            {t("onboardingStepLanguageTitle")}
          </h1>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            {t("onboardingStepLanguageBody")}
          </p>
          <div className="grid grid-cols-2 gap-3" role="radiogroup">
            {locales.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={state.locale === item.id}
                onClick={() => state.selectLocale(item.id)}
                className="rounded-lg border px-4 py-3 text-left text-sm font-medium"
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {state.onboardingStep === "theme" && (
        <section className="space-y-4">
          <h1 className="text-xl font-bold">{t("onboardingStepThemeTitle")}</h1>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            {t("onboardingStepThemeBody")}
          </p>
          <div className="grid grid-cols-3 gap-3" role="radiogroup">
            {themes.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={state.theme === item.id}
                onClick={() => state.selectTheme(item.id)}
                className="rounded-lg border px-3 py-2 text-sm font-medium"
              >
                {item.label}
              </button>
            ))}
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
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                state.completeOnboarding({ createQuickstart: false })
              }
              className="rounded-lg border px-4 py-2 text-sm font-medium"
            >
              {t("onboardingStartEmpty")}
            </button>
            <button
              type="button"
              onClick={() =>
                state.completeOnboarding({ createQuickstart: true })
              }
              className="rounded-lg border px-4 py-2 text-sm font-semibold"
              style={{ borderColor: "var(--accent-primary)" }}
            >
              {t("onboardingCreateQuickstartVault")}
            </button>
          </div>
        </section>
      )}

      <footer className="mt-6 flex justify-between border-t pt-4">
        <button
          type="button"
          disabled={currentIdx === 0}
          onClick={() => state.setOnboardingStep(prevStep)}
          className="rounded border px-3 py-1.5 text-sm"
        >
          {t("onboardingBackButton")}
        </button>
        {state.onboardingStep !== "finish" && (
          <button
            type="button"
            onClick={() => state.setOnboardingStep(nextStep)}
            className="rounded border px-4 py-1.5 text-sm font-semibold"
          >
            {t("onboardingNextButton")}
          </button>
        )}
      </footer>
    </dialog>
  );
}
