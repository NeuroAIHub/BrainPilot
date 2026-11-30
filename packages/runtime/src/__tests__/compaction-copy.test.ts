import { describe, expect, it } from "vitest";
import { compactionCopy } from "../compaction-copy.js";

describe("user-facing compaction copy", () => {
  it("describes the completed cleanup in plain language and hides token counts in details", () => {
    const copy = compactionCopy({
      phase: "end",
      reason: "threshold",
      tokensBefore: 25_857,
      estimatedTokensAfter: 19_752,
    });
    expect(copy.level).toBe("info");
    expect(copy.message).toBe("已整理前面的对话，可以继续了。");
    expect(copy.message).not.toMatch(/token|Agent|principal|上下文|压缩/i);
    expect(copy.details).toContain("25,857");
    expect(copy.details).toContain("19,752");
    expect(copy.details).toContain("接近上下文上限");
  });

  it("describes the in-progress cleanup without engineering jargon", () => {
    const copy = compactionCopy({ phase: "start", reason: "threshold" });
    expect(copy.message).toBe("正在整理前面的对话，以便继续…");
    expect(copy.message).not.toMatch(/token|Agent|principal|上下文|压缩/i);
    expect(copy.details).toContain("接近上下文上限");
  });

  it("keeps failure details but gives the user a plain headline", () => {
    const copy = compactionCopy({
      phase: "failed",
      reason: "threshold",
      detail: "upstream 500",
    });
    expect(copy.level).toBe("warning");
    expect(copy.message).toBe("前面的对话暂时没能整理完成，可以重试或新开一段对话。");
    expect(copy.details).toContain("upstream 500");
  });
});
