import { describe, expect, it } from "vitest";
import { reduceMessagesForEvent, stripInternalTraceNarration } from "../contexts/messageReducer";

describe("internal trace acknowledgements never reach the user", () => {
  it("removes a leaked acknowledgement and keeps the user-facing question", () => {
    expect(stripInternalTraceNarration(
      "Trace recorded. 等待你对分析方案的确认——可以按 Pearson 相关性分析吗？",
    )).toBe("等待你对分析方案的确认——可以按 Pearson 相关性分析吗？");
  });

  it("removes English and Chinese variants on their own line", () => {
    expect(stripInternalTraceNarration("结论如下。\nTrace node recorded.\n继续。"))
      .toBe("结论如下。\n继续。");
    expect(stripInternalTraceNarration("✅ Trace recorded.\n\n可以继续了。"))
      .toBe("可以继续了。");
    expect(stripInternalTraceNarration("已记录到 Trace。我们继续。"))
      .toBe("我们继续。");
  });

  it("leaves ordinary scientific prose untouched", () => {
    const text = "位置野稳定性用 session1 与 session2 的 Pearson 相关衡量。";
    expect(stripInternalTraceNarration(text)).toBe(text);
  });

  it("never rewrites a user prompt", () => {
    const next = reduceMessagesForEvent([], {
      type: "TEXT_MESSAGE_CHUNK",
      messageId: "user-1",
      role: "user",
      delta: "Trace recorded. 这是我自己写的提示词。",
    } as never);
    expect(next[0]?.content).toBe("Trace recorded. 这是我自己写的提示词。");
  });
});
