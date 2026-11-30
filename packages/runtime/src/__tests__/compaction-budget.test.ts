/**
 * Window-aware compaction budgets.
 *
 * Pi's defaults (reserve 16,384 + keepRecent 20,000) do not fit a 32K window:
 * the trigger fires at 16,384 while the cut point needs 20,000 recent tokens,
 * so prepareCompaction() returns undefined and the session cannot continue.
 * Every supported window must leave room for the system prompt, the retained
 * recent conversation and the summary itself.
 */
import { describe, expect, it } from "vitest";
import { resolveCompactionSettings } from "../pi-provider.js";

/** The real 32K failure shape measured in the 7a diagnostic. */
const SYSTEM_PROMPT_TOKENS = 10_915;
/** Room for the summary and the next assistant turn. */
const SUMMARY_HEADROOM = 4_096;
const MIN_KEEP_RECENT = 4_096;

const KNOWN_WINDOWS = [
  ["32K", 32_768, 8_192, 4_096],
  ["64K", 65_536, 16_384, 20_000],
  ["128K", 131_072, 16_384, 20_000],
  ["256K", 262_144, 16_384, 20_000],
  ["1M", 1_000_000, 100_000, 64_000],
] as const;

describe("resolveCompactionSettings — feasible budgets for every window", () => {
  it.each(KNOWN_WINDOWS)(
    "%s uses the documented reserve and recent-token budget",
    (_label, window, reserveTokens, keepRecentTokens) => {
      expect(resolveCompactionSettings(window)).toEqual({
        enabled: true,
        reserveTokens,
        keepRecentTokens,
      });
    },
  );

  it.each(KNOWN_WINDOWS)(
    "%s keeps reserve + keepRecent under 60%% of the window",
    (_label, window, _reserve, _keep) => {
      const settings = resolveCompactionSettings(window);
      expect(settings).toBeDefined();
      const sum = settings!.reserveTokens + settings!.keepRecentTokens;
      expect(sum).toBeLessThanOrEqual(Math.floor(window * 0.6));
      expect(settings!.reserveTokens).toBeGreaterThan(0);
      expect(settings!.keepRecentTokens).toBeGreaterThanOrEqual(MIN_KEEP_RECENT);
    },
  );

  it.each(KNOWN_WINDOWS)(
    "%s leaves room for the system prompt, recent context and a summary",
    (_label, window, _reserve, _keep) => {
      const settings = resolveCompactionSettings(window)!;
      const safeRequestBudget = window - settings.reserveTokens;
      expect(SYSTEM_PROMPT_TOKENS + settings.keepRecentTokens + SUMMARY_HEADROOM)
        .toBeLessThanOrEqual(safeRequestBudget);
      // The trigger must leave enough non-system history for Pi to find a cut.
      expect(safeRequestBudget - SYSTEM_PROMPT_TOKENS)
        .toBeGreaterThan(settings.keepRecentTokens);
    },
  );

  it("uses the 32K diagnostic values", () => {
    expect(resolveCompactionSettings(32_768)).toEqual({
      enabled: true,
      reserveTokens: 8_192,
      keepRecentTokens: 4_096,
    });
  });

  it("keeps the 32K post-compaction floor below the trigger for CJK text", () => {
    // Real D-final-conversation usage showed ~1.46 real provider tokens per
    // character-based estimate for Chinese notes. The retained recent context
    // and summary both carry that inflation; the ASCII-ish system prompt does
    // not. A halved recent budget is what keeps the rebuilt context under the
    // window - reserve trigger instead of immediately re-arming compaction.
    const settings = resolveCompactionSettings(32_768)!;
    const cjkInflation = 1.46;
    const trigger = 32_768 - settings.reserveTokens;
    const realFloor = SYSTEM_PROMPT_TOKENS
      + Math.ceil((settings.keepRecentTokens + SUMMARY_HEADROOM) * cjkInflation);
    expect(realFloor).toBeLessThanOrEqual(trigger);
    expect(trigger - realFloor).toBeGreaterThanOrEqual(1_500);
  });

  it.each([
    ["100K auto", 100_000],
    ["200K auto", 200_000],
    ["500K auto", 500_000],
  ])("derives a feasible budget from the final model window for %s", (_label, window) => {
    const settings = resolveCompactionSettings({ contextWindow: window });
    expect(settings).toBeDefined();
    expect(settings).toEqual(resolveCompactionSettings(window));
    const sum = settings!.reserveTokens + settings!.keepRecentTokens;
    expect(sum).toBeLessThanOrEqual(Math.floor(window * 0.6));
    expect(settings!.keepRecentTokens).toBeGreaterThanOrEqual(MIN_KEEP_RECENT);
    const safeRequestBudget = window - settings!.reserveTokens;
    expect(SYSTEM_PROMPT_TOKENS + settings!.keepRecentTokens + SUMMARY_HEADROOM)
      .toBeLessThanOrEqual(safeRequestBudget);
  });

  it("still returns undefined when no window is known at all", () => {
    expect(resolveCompactionSettings(undefined)).toBeUndefined();
    expect(resolveCompactionSettings({})).toBeUndefined();
  });
});
