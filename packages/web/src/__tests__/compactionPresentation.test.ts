import { describe, expect, it } from "vitest";
import type { SystemMessageView } from "../contracts/backend";
import { translate } from "../i18n/translate";
import { compactionPresentation } from "../components/chat/compactionPresentation";
import { displayAgentName } from "../components/chat/agentName";

const view = (message: string, details?: string): SystemMessageView => ({
  level: "info",
  message,
  details,
  recoverable: true,
});

describe("compaction presentation", () => {
  it("localizes a legacy runtime compaction message and moves token counts into details", () => {
    const zh = compactionPresentation(
      view("✅ Agent principal 上下文压缩完成 (接近上下文上限)：25,857 → ~19,752 tokens"),
      (key, vars) => translate("zh-CN", key, vars),
    );
    expect(zh?.message).toBe("已整理前面的对话，可以继续了。");
    expect(zh?.message).not.toContain("Agent");
    expect(zh?.details).toContain("25,857");
    expect(zh?.details).toContain("19,752");

    const en = compactionPresentation(
      view("🗜️ Agent principal 正在压缩上下文 (接近上下文上限)…"),
      (key, vars) => translate("en-US", key, vars),
    );
    expect(en?.message).toBe("Tidying up the earlier conversation so we can keep going…");
    expect(en?.message).not.toContain("Agent");
  });

  it("shows a friendly name for the principal in signatures", () => {
    expect(displayAgentName("principal", (key, vars) => translate("zh-CN", key, vars)))
      .toBe("BrainPilot");
    expect(displayAgentName("principal", (key, vars) => translate("en-US", key, vars)))
      .toBe("BrainPilot");
    expect(displayAgentName("engineer", (key, vars) => translate("zh-CN", key, vars)))
      .toBe("engineer");
  });

  it("leaves unrelated system messages untouched", () => {
    expect(compactionPresentation(view("session saved"), (key, vars) => translate("zh-CN", key, vars)))
      .toBeNull();
  });
});
