import { describe, expect, it } from "vitest";
import files from "../i18n/messages/files";

describe("UX3 — file sidebar empty state", () => {
  it("uses a short empty phrase in both languages", () => {
    expect(files["zh-CN"]["files.tier.empty"]).toBe("暂无文件");
    expect(files["en-US"]["files.tier.empty"]).toBe("No files");
    expect(files["zh-CN"]["files.tier.emptyData"]).toBe("暂无文件");
    expect(files["en-US"]["files.tier.emptyData"]).toBe("No files");
    for (const locale of ["zh-CN", "en-US"] as const) {
      expect(files[locale]["files.tier.empty"] ?? "").not.toContain("还没有");
    }
  });
});
