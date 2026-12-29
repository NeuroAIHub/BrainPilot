import { Server, Sparkles, X, type LucideIcon } from "lucide-react";
import type { OnboardingStepDone } from "./onboarding";

export type { OnboardingStepDone } from "./onboarding";

interface OnboardingCardProps {
  /** Completion for steps 1–2. Completed steps are not rendered. */
  steps: OnboardingStepDone;
  /** Same handler as the existing "Add model service" banner CTA. */
  onAddProvider: (trigger: HTMLButtonElement) => void;
  /** Step 2: focus the composer textarea. */
  onFocusComposer: () => void;
  onDismiss: () => void;
  t: (key: string) => string;
}

interface OnboardingStepDefinition {
  icon: LucideIcon;
  labelKey: string;
  action: "provider" | "focus";
}

const STEPS: readonly OnboardingStepDefinition[] = [
  { icon: Server, labelKey: "chat.onboarding.step.addProvider", action: "provider" },
  { icon: Sparkles, labelKey: "chat.onboarding.step.start", action: "focus" },
];

/**
 * Compact first-screen checklist. Completed items disappear; when every item
 * is done the whole card disappears, so the first screen carries no leftovers.
 */
export function OnboardingCard({
  steps,
  onAddProvider,
  onFocusComposer,
  onDismiss,
  t,
}: OnboardingCardProps) {
  const visible = STEPS.map((step, index) => ({ step, index })).filter(
    ({ index }) => steps[index] !== true,
  );
  if (visible.length === 0) return null;
  if (visible.length === 1 && visible[0]!.step.action === "focus") {
    return (
      <section className="onboarding-quick" data-testid="onboarding-card" aria-label={t("chat.onboarding.title")}>
        <button type="button" onClick={onFocusComposer}>{t("chat.onboarding.step.start")}</button>
        <button type="button" data-testid="onboarding-dismiss" onClick={onDismiss}
          aria-label={t("chat.onboarding.dismiss")} title={t("chat.onboarding.dismiss")}>
          <X size={14} aria-hidden="true" />
        </button>
      </section>
    );
  }

  return (
    <section
      className="onboarding-card"
      data-testid="onboarding-card"
      aria-label={t("chat.onboarding.title")}
    >
      <div className="onboarding-card__header">
        <h2 className="onboarding-card__title">{t("chat.onboarding.title")}</h2>
        <button
          type="button"
          className="onboarding-card__dismiss"
          data-testid="onboarding-dismiss"
          aria-label={t("chat.onboarding.dismiss")}
          title={t("chat.onboarding.dismiss")}
          onClick={onDismiss}
        >
          <X aria-hidden="true" size={14} strokeWidth={1.75} />
        </button>
      </div>
      <ol className="onboarding-card__steps">
        {visible.map(({ step }) => {
          const Icon = step.icon;
          const body = (
            <>
              <span className="onboarding-card__icon">
                <Icon aria-hidden="true" size={16} strokeWidth={1.75} />
              </span>
              <span className="onboarding-card__label">{t(step.labelKey)}</span>
            </>
          );

          return (
            <li className="onboarding-card__item" key={step.labelKey}>
              {step.action === "provider" ? (
                <button
                  type="button"
                  className="onboarding-card__step"
                  onClick={(event) => onAddProvider(event.currentTarget)}
                >
                  {body}
                </button>
              ) : (
                <button
                  type="button"
                  className="onboarding-card__step"
                  onClick={onFocusComposer}
                >
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
