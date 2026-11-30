import { describe, expect, it } from "vitest";
import settingsMessages from "../i18n/messages/settings";
import {
  contextWindowLabel,
  contextWindowOptions,
  contextWindowSelectValue,
  parseContextWindowOption,
  providerContextPayload,
  shouldShowCompactionHint,
  shouldShowSmallContextWindowHint,
} from "../components/settings/providerContextWindow";

describe("provider context-window presets", () => {
  it("offers auto, 32K, 128K, 256K and 1M in that order", () => {
    expect(contextWindowOptions("Auto")).toEqual([
      { label: "Auto", value: "" },
      { label: "32K", value: "32768" },
      { label: "128K", value: "131072" },
      { label: "256K", value: "262144" },
      { label: "1M", value: "1000000" },
    ]);
  });

  it("turns the 32K selection into the numeric context window the save request carries", () => {
    const form = { contextWindow: parseContextWindowOption("32768"), maxTokens: "" };
    expect(form.contextWindow).toBe(32_768);
    // Create sends the numeric preset; update sends the same value. A blank
    // max output stays omitted on create and clears the override on update.
    expect(providerContextPayload(form, { isEdit: false })).toEqual({
      contextWindow: 32_768,
      maxTokens: undefined,
    });
    expect(providerContextPayload(form, { isEdit: true })).toEqual({
      contextWindow: 32_768,
      maxTokens: null,
    });
  });

  it("reopens the edit form on the saved preset", () => {
    expect(contextWindowSelectValue(32_768)).toBe("32768");
    expect(contextWindowSelectValue(131_072)).toBe("131072");
    expect(contextWindowSelectValue(null)).toBe("");
    expect(contextWindowSelectValue(undefined)).toBe("");
  });

  it("shows the small-window hint only for 32K with a blank max output", () => {
    expect(shouldShowSmallContextWindowHint(32_768, "")).toBe(true);
    expect(shouldShowSmallContextWindowHint(32_768, "   ")).toBe(true);
    expect(shouldShowSmallContextWindowHint(32_768, "4096")).toBe(false);
    expect(shouldShowSmallContextWindowHint(262_144, "")).toBe(false);
    expect(shouldShowSmallContextWindowHint(undefined, "")).toBe(false);
  });

  it("shows the compaction hint only for the 1M window", () => {
    expect(shouldShowCompactionHint(1_000_000)).toBe(true);
    expect(shouldShowCompactionHint(undefined)).toBe(false);
    expect(shouldShowCompactionHint(32_768)).toBe(false);
    expect(shouldShowCompactionHint(131_072)).toBe(false);
    expect(shouldShowCompactionHint(262_144)).toBe(false);
  });

  it("labels the list summary for every preset and falls back to auto", () => {
    expect(contextWindowLabel(32_768)).toBe("32K");
    expect(contextWindowLabel(131_072)).toBe("128K");
    expect(contextWindowLabel(262_144)).toBe("256K");
    expect(contextWindowLabel(1_000_000)).toBe("1M");
    expect(contextWindowLabel(undefined)).toBeNull();
    expect(contextWindowLabel(null)).toBeNull();
  });

  it("ships the small-window hint in both locales", () => {
    expect(settingsMessages["zh-CN"]["settings.providerForm.smallContextWindowHint"]).toContain("32K");
    expect(settingsMessages["en-US"]["settings.providerForm.smallContextWindowHint"]).toContain("32K");
  });
});
