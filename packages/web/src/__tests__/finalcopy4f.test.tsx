import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TraceNode } from "../contracts/backend";
import { messages } from "../i18n/messages";
import { translate } from "../i18n/translate";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";

// Final-copy 4f — the last user-facing engineering words in the settings
// tools section and the trace node detail. These assertions are deliberately
// catalogue-wide: a new value containing "后端"/"backend" or
// "系统把握"/"System confidence" should fail rather than slip through.
const locale = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  const t = (key: string, vars?: Record<string, string | number>) =>
    actual.translate(locale.current, key, vars);
  return { useT: () => t };
});
vi.mock("../utils/api", () => ({
  api: {
    toolToggles: {
      get: vi.fn(async () => ({})),
      update: vi.fn(async (next: Record<string, boolean>) => next),
    },
  },
}));

import { BuiltinToolsSection } from "../components/settings/BuiltinToolsSection";

const zh = messages["zh-CN"];
const en = messages["en-US"];

/** Text a sighted user reads: tags and entities are dropped. */
function userFacingText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const confidenceNode: TraceNode = {
  id: "n-confidence",
  title: "比较两种统计方案",
  type: "task",
  status: "completed",
  confidence: "high",
  confidenceReason: "两种方案在三个数据集上的结论一致。",
  parents: [],
  artifacts: [],
  parentIds: [],
  childIds: [],
  toolCalls: [],
};

describe.each(["zh-CN", "en-US"] as const)("final-copy 4f — no user-facing engineering words (%s)", (loc) => {
  const catalogue = messages[loc];

  it("does not expose 后端 or backend in any user-facing message", () => {
    const offenders = Object.entries(catalogue)
      .filter(([, value]) => /后端|\bbackends?\b/i.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("does not expose 系统把握 or System confidence in any user-facing message", () => {
    const offenders = Object.entries(catalogue)
      .filter(([, value]) => /系统把握|\bsystem confidence\b/i.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});

describe("final-copy 4f — required researcher-facing wording", () => {
  it("Zh restart hint is short and avoids the backend", () => {
    expect(zh["settings.builtinTools.restartHint"]).toBe("新对话生效，当前对话需重启应用");
    expect(zh["settings.builtinTools.restartHint"]).not.toContain("后端");
  });

  it("En restart hint is short and avoids the backend", () => {
    expect(en["settings.builtinTools.restartHint"]).toBe(
      "Applies to new chats; current chats need an app restart",
    );
    expect(en["settings.builtinTools.restartHint"]).not.toMatch(/\bbackend\b/i);
  });

  it("describes evidence support without a second explanatory line", () => {
    expect(zh["trace.node.confidence"]).toBe("证据支持度：{level}");
    expect(en["trace.node.confidence"]).toBe("Evidence support: {level}");
    expect(zh["trace.node.confidenceHint"]).toBe("");
    expect(en["trace.node.confidenceHint"]).toBe("");
  });
});

describe.each(["zh-CN", "en-US"] as const)("final-copy 4f — rendered surfaces (%s)", (loc) => {
  it("renders the settings tools body without engineering words", () => {
    locale.current = loc;
    const text = userFacingText(renderToStaticMarkup(<BuiltinToolsSection />));
    expect(text).toContain(loc === "zh-CN" ? "查找数据分析和实验流程" : "Find research skills by keyword");
    expect(text).not.toMatch(/后端|\bbackend\b/i);
  });

  it("keeps the evidence level and its reason in the node detail", () => {
    locale.current = loc;
    const html = renderToStaticMarkup(
      <TraceNodeDetail
        node={confidenceNode}
        onSelectNode={() => {}}
        t={(key, vars) => translate(loc, key, vars)}
      />,
    );
    const text = userFacingText(html);
    if (loc === "zh-CN") {
      expect(text).toContain("证据支持度：高");
      expect(text).not.toContain("表示这一步的结论有多可靠");
    } else {
      expect(text).toContain("Evidence support: High");
      expect(text).not.toMatch(/how reliable/i);
    }
    expect(text).toContain(confidenceNode.confidenceReason);
    expect(text).not.toMatch(/系统把握|System confidence/i);
  });
});
