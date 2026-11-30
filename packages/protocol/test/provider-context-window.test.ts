import { describe, expect, it } from "vitest";
import {
  ProviderContextWindowSchema,
  ProviderProfileCreateSchema,
} from "../src/domain.js";

/**
 * Small-window presets (32K / 128K) must be part of the closed wire set so the
 * Settings form can persist them, while arbitrary numbers stay rejected.
 */
describe("ProviderContextWindowSchema — form presets", () => {
  it.each([32_768, 131_072, 262_144, 1_000_000])("accepts the %i preset", (value) => {
    expect(ProviderContextWindowSchema.parse(value)).toBe(value);
    expect(
      ProviderProfileCreateSchema.safeParse({
        name: "preset",
        models: ["m"],
        context_window: value,
      }).success,
    ).toBe(true);
  });

  it("still rejects a non-preset window such as 40000", () => {
    expect(ProviderContextWindowSchema.safeParse(40_000).success).toBe(false);
    expect(
      ProviderProfileCreateSchema.safeParse({
        name: "preset",
        models: ["m"],
        context_window: 40_000,
      }).success,
    ).toBe(false);
  });
});
