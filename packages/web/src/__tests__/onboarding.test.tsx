import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages } from "../i18n/messages";
import { OnboardingCard, type OnboardingStepDone } from "../components/chat/OnboardingCard";
import {
  ONBOARDING_DISMISSED_KEY,
  providerNoticeVisible,
  readOnboardingDismissed,
  resolveOnboardingView,
  writeOnboardingDismissed,
  type OnboardingStorage,
} from "../components/chat/onboarding";

const zh = messages["zh-CN"];
const en = messages["en-US"];

const view = (overrides: Partial<Parameters<typeof resolveOnboardingView>[0]> = {}) =>
  resolveOnboardingView({
    dismissed: false,
    hasProvider: false,
    hasSessionOrMessages: false,
    hasMessages: false,
    ...overrides,
  });

const steps = (overrides: Partial<Parameters<typeof resolveOnboardingView>[0]> = {}) =>
  view(overrides).steps;

const renderCard = (
  stepState: OnboardingStepDone = [false, false, false],
  locale: "zh-CN" | "en-US" = "zh-CN",
) => renderToStaticMarkup(
  <OnboardingCard
    steps={stepState}
    onAddProvider={() => undefined}
    onFocusComposer={() => undefined}
    onDismiss={() => undefined}
    t={(key) => messages[locale][key] ?? key}
  />,
);

function memoryStorage(initial: Record<string, string> = {}): OnboardingStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("onboarding display conditions", () => {
  it("shows on first open with no model service and no session", () => {
    expect(view()).toEqual({ visible: true, steps: [false, false, false] });
  });

  it("shows when a model service exists but there is no session yet", () => {
    expect(view({ hasProvider: true })).toEqual({ visible: true, steps: [true, false, false] });
  });

  it("shows in an empty existing session and marks step 2", () => {
    expect(steps({ hasProvider: true, hasSessionOrMessages: true })).toEqual([true, true, false]);
    expect(view({ hasProvider: true, hasSessionOrMessages: true }).visible).toBe(true);
  });

  it("hides after the close button was remembered", () => {
    expect(view({ dismissed: true }).visible).toBe(false);
  });

  it("hides once the first screen has messages", () => {
    expect(view({ hasMessages: true }).visible).toBe(false);
  });

  it("treats a session or messages as step 2, but never completes step 3", () => {
    expect(steps({ hasSessionOrMessages: true })).toEqual([false, true, false]);
    expect(steps({ hasProvider: true, hasSessionOrMessages: true })).toEqual([true, true, false]);
    expect(steps({ hasProvider: true, hasSessionOrMessages: true })[2]).toBe(false);
  });
});

describe("onboarding dismissal storage", () => {
  it("persists a dismissal and reads it back", () => {
    const storage = memoryStorage();
    expect(readOnboardingDismissed(storage)).toBe(false);
    writeOnboardingDismissed(storage);
    expect(storage.getItem(ONBOARDING_DISMISSED_KEY)).toBe("1");
    expect(readOnboardingDismissed(storage)).toBe(true);
  });

  it("shows every time when storage reads throw", () => {
    const storage: OnboardingStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readOnboardingDismissed(storage)).toBe(false);
    expect(view({ dismissed: readOnboardingDismissed(storage) }).visible).toBe(true);
  });

  it("never lets a failing write escape", () => {
    const storage: OnboardingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => writeOnboardingDismissed(storage)).not.toThrow();
  });
});

describe("onboarding / no-provider banner mutual exclusion", () => {
  it("hides the Add Provider banner while the guide is visible", () => {
    expect(providerNoticeVisible("add-provider", true)).toBe(false);
  });

  it("restores the Add Provider banner once the guide is dismissed", () => {
    expect(providerNoticeVisible("add-provider", false)).toBe(true);
  });

  it("leaves the other notices untouched", () => {
    expect(providerNoticeVisible("choose-model", true)).toBe(true);
    expect(providerNoticeVisible("load-failed", true)).toBe(true);
    expect(providerNoticeVisible("none", true)).toBe(false);
  });
});

describe("onboarding card accessibility and labels", () => {
  it("gives the close control an accessible label in zh-CN", () => {
    const html = renderCard();
    expect(html).toContain('data-testid="onboarding-card"');
    expect(html).toContain('data-testid="onboarding-dismiss"');
    expect(html).toContain('aria-label="关闭引导"');
    expect(html).toContain('title="关闭引导"');
  });

  it("gives the close control an accessible label in en-US", () => {
    expect(renderCard([false, false, false], "en-US"))
      .toContain('aria-label="Dismiss getting-started guide"');
  });

  it("marks completed steps with a check and screen-reader text", () => {
    const html = renderCard([true, true, false]);
    expect(html).toContain("onboarding-card__step--done");
    expect((html.match(/onboarding-card__check/g) ?? []).length).toBe(2);
    expect((html.match(/已完成/g) ?? []).length).toBe(2);
  });

  it("renders the process explanation as a tip, not a checklist step", () => {
    const html = renderCard();
    expect(html).toContain("onboarding-card__tip");
    expect(html).toContain("提示");
    expect(html).not.toContain("onboarding-card__step--static");
    expect((html.match(/<button/g) ?? []).length).toBe(3); // two actionable steps + close
  });
});

describe("onboarding i18n keys", () => {
  const expected = [
    "chat.onboarding.title",
    "chat.onboarding.step.addProvider",
    "chat.onboarding.step.start",
    "chat.onboarding.step.track",
    "chat.onboarding.tip",
    "chat.onboarding.completed",
    "chat.onboarding.dismiss",
  ] as const;

  it("defines exactly the same onboarding keys in zh-CN and en-US", () => {
    const zhKeys = Object.keys(zh).filter((key) => key.startsWith("chat.onboarding.")).sort();
    const enKeys = Object.keys(en).filter((key) => key.startsWith("chat.onboarding.")).sort();
    expect(zhKeys).toEqual([...expected].sort());
    expect(enKeys).toEqual(zhKeys);
  });

  it("keeps the agreed terminology", () => {
    expect(zh["chat.onboarding.step.addProvider"]).toContain("模型服务");
    expect(zh["chat.onboarding.step.start"]).toContain("示例");
    expect(zh["chat.onboarding.step.track"]).toContain("过程");
    expect(zh["chat.onboarding.tip"]).toBe("提示");
    expect(en["chat.onboarding.step.addProvider"]).toContain("model service");
    expect(en["chat.onboarding.step.start"]).toContain("example");
    expect(en["chat.onboarding.step.track"]).toContain("Process");
  });
});
