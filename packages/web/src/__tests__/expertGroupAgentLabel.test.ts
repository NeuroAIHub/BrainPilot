import { describe, expect, it } from "vitest";
import { displayAgentName } from "../components/chat/agentName";
import { translate } from "../i18n/translate";

const zh = (key: string, vars?: Record<string, string | number>) =>
  translate("zh-CN", key, vars);
const en = (key: string, vars?: Record<string, string | number>) =>
  translate("en-US", key, vars);

function summary(locale: "zh-CN" | "en-US", agent: string, count: number): string {
  const t = locale === "zh-CN" ? zh : en;
  return translate(locale, "chat.expertGroup.summary", {
    agent: displayAgentName(agent, t),
    count,
  });
}

describe("expert activity summary agent label", () => {
  it("presents the internal trace role as a plain-language process label", () => {
    expect(displayAgentName("trace", zh)).toBe("过程记录");
    expect(displayAgentName("trace", en)).toBe("Process log");
  });

  it("never exposes the internal trace id in the collapsed summary", () => {
    const zhSummary = summary("zh-CN", "trace", 13);
    expect(zhSummary).toContain("过程记录");
    expect(zhSummary).toContain("13");
    expect(zhSummary).not.toContain("trace");

    const enSummary = summary("en-US", "trace", 13);
    expect(enSummary).toContain("Process log");
    expect(enSummary).toContain("13");
    expect(enSummary).not.toContain("trace");
  });

  it("keeps other agent ids and the BrainPilot product label unchanged", () => {
    expect(displayAgentName("analyst", zh)).toBe("analyst");
    expect(displayAgentName("principal", zh)).toBe("BrainPilot");
    expect(displayAgentName(undefined, zh)).toBe("");
  });
});
