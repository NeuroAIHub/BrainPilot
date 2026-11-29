import { describe, expect, it } from "vitest";
import files from "../i18n/messages/files";

describe("UX3 — file sidebar empty state", () => {
  it("replaces the bare placeholder with a guiding sentence in both languages", () => {
    for (const locale of ["zh-CN", "en-US"] as const) {
      const empty = files[locale]["files.tier.empty"] ?? "";
      expect(empty).not.toBe("（空）");
      expect(empty).not.toBe("(empty)");
      expect(empty.length).toBeGreaterThan(12);
    }
    expect(files["zh-CN"]["files.tier.empty"]).toContain("还没有文件");
    expect(files["en-US"]["files.tier.empty"]).toContain("No files yet");
    expect(files["zh-CN"]["files.tier.emptyData"]).toContain("长期资料库");
    expect(files["en-US"]["files.tier.emptyData"]).toContain("long-term library");
  });
});
