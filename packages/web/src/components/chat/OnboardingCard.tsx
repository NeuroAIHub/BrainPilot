import { Check, Lightbulb, Server, Sparkles, X, type LucideIcon } from "lucide-react";
import type { OnboardingStepDone } from "./onboarding";

export type { OnboardingStepDone } from "./onboarding";

interface OnboardingCardProps {
  /** Completion for steps 1–2; the third item is a tip and never ticks. */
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
 * Compact first-screen guide. Steps 1 and 2 are actionable checklist items;
 * the Process explanation is a tip (D02), not a third step that can never be
 * ticked. Keeping it outside the ordered list removes the checkbox semantics.
 */
export function OnboardingCard({
  steps,
  onAddProvider,
  onFocusComposer,
  onDismiss,
  t,
}: OnboardingCardProps) {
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
          <X aria-hidden="true" size={14} />
        </button>
      </div>
      <ol className="onboarding-card__steps">
        {STEPS.map((step, index) => {
          const done = steps[index] === true;
          const Icon = step.icon;
          const className = `onboarding-card__step${done ? " onboarding-card__step--done" : ""}`;
          const body = (
            <>
              <span className="onboarding-card__icon">
                <Icon aria-hidden="true" size={16} />
              </span>
              <span className="onboarding-card__label">{t(step.labelKey)}</span>
              {done ? (
                <span className="onboarding-card__status">
                  <Check aria-hidden="true" className="onboarding-card__check" size={14} />
                  <span className="sr-only">{t("chat.onboarding.completed")}</span>
                </span>
              ) : null}
            </>
          );

          return (
            <li className="onboarding-card__item" key={step.labelKey}>
              {step.action === "provider" ? (
                <button
                  type="button"
                  className={className}
                  data-done={done ? "true" : undefined}
                  onClick={(event) => onAddProvider(event.currentTarget)}
                >
                  {body}
                </button>
              ) : (
                <button
                  type="button"
                  className={className}
                  data-done={done ? "true" : undefined}
                  onClick={onFocusComposer}
                >
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <p className="onboarding-card__tip" data-testid="onboarding-tip">
        <span className="onboarding-card__tip-badge">{t("chat.onboarding.tip")}</span>
        <Lightbulb aria-hidden="true" className="onboarding-card__icon" size={16} />
        <span className="onboarding-card__label">{t("chat.onboarding.step.track")}</span>
      </p>
    </section>
  );
}
