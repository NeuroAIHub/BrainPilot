import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FileText, Globe2 } from "lucide-react";
import { MessageStream } from "../components/chat/MessageStream";
import { inferResearchPhase } from "../components/chat/researchProgress";
import { formatTraceNodeTitle, formatTraceToolName } from "../components/session/traceLayout";
import type { ChatMessage } from "../contracts/backend";
import { translate } from "../i18n/translate";
import { getToolIcon } from "../utils/traceIcons";

const locale = vi.hoisted(() => ({ value: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => translate(locale.value, key) }));

describe.each([
  ["save_delivery_scripts", "保存分析脚本", "Save analysis scripts"],
  ["run_delivery", "生成图表与报告草稿", "Generate figures and a draft report"],
] as const)("delivery action %s", (name, zh, en) => {
  it.each(["zh-CN", "en-US"] as const)("names only exact built-ins in %s", (lang) => {
    const t = (key: string) => translate(lang, key);
    const label = lang === "zh-CN" ? zh : en;
    expect(formatTraceToolName(name, t)).toBe(label);
    expect(formatTraceNodeTitle(name, t)).toBe(label);
    expect(getToolIcon(name)).toBe(FileText);
    expect(formatTraceToolName("mcp__example__" + name, t)).toBe("example · " + name);
    expect(getToolIcon("mcp__example__" + name)).toBe(Globe2);
    expect(formatTraceToolName(name.toUpperCase(), t)).not.toBe(label);
    expect(formatTraceToolName(name + "_other", t)).not.toBe(label);
  });

  it.each(["zh-CN", "en-US"] as const)("keeps failure separate from the action and raw id in %s", lang => {
    locale.value = lang;
    const text = lang === "zh-CN" ? zh : en;
    const step: ChatMessage = { id: "t", role: "assistant", agent: "principal", kind: "tool", toolName: name,
      content: "", createdAt: "2026-12-31T00:00:00Z", streaming: true };
    const phase = (s: ChatMessage) => inferResearchPhase([{ type: "activity", id: "act", steps: [s], streaming: true }], true);
    expect(translate(lang, phase(step)!)).toBe(text);
    expect(phase({ ...step, streaming: false, toolStatus: "completed" })).toBeNull();
    for (const toolStatus of ["failed", "interrupted"] as const) {
      const failed = { ...step, streaming: false, toolStatus, toolResult: "fixture result" };
      expect(phase(failed)).toBe("chat.research.toolFailed");
      const html = renderToStaticMarkup(<MessageStream messages={[failed]} />);
      const [activity, technical] = html.split('class="activity-step__technical"');
      expect(activity).toContain(text);
      expect(activity).toContain(translate(lang, "chat.toolStatus." + toolStatus));
      expect(activity).not.toContain(name);
      expect(technical).toContain(name);
      expect(technical).toContain("fixture result");
    }
  });
});
