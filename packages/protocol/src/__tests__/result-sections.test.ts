import { describe, expect, it } from "vitest";
import { hasResultSections, splitResultSections } from "../result-sections.js";

// Real rc.4 partial handoff captured from s2-final-ui.json (cards[0].text).
// Only the card body is kept; the UI header/agent line and the unrelated
// absolute workspace path are omitted. No credential-like fields are present.
const S2_REAL_CARD = `【已完成】
1. 确认日期窗口：今天为 2026-12-03，"近三年" = 2023-12-03 至 2026-12-03（正式发表日期口径）。
2. 完成多路检索（PubMed 域限定 + 通用网页，多个检索式），筛出窗口内直接相关候选 2 篇：
   - ① Theta-Alpha Connectivity in the Hippocampal-Entorhinal Circuit Predicts Working Memory Load（2024-01-24 发表，PMID 38050110）——标题、日期、摘要内容已经 PubMed 检索页核实：13 名患者 iEEG 显示工作记忆维持期海马→内嗅皮层 theta/alpha（2–12 Hz）相位同步与单向影响随负载增加并预测负载。待核实：作者、期刊、DOI。
5. 已保存交接报告（含以上全部内容 + 下一步核验清单）：[docs/reports/theta_working_memory_references.md](docs/reports/theta_working_memory_references.md)

【还差什么】
- 3 篇文献凑齐且题录全部核实：目前仅 1 篇在窗内候选完成部分核实（缺作者/期刊/DOI），第 2 篇仅标题可核实，第 3 篇尚未发现。
- 根因：题录核验工具 tavily_extract 连续超时被运行时熔断，无法抓取 PubMed 详情页 / Crossref / EuropePMC / OpenAlex API 完成作者-期刊-DOI 核验。

【建议下一步】
1. 恢复抓取能力后（或交由有 bash 的 engineer 运行 literature-search-europepmc / literature-search-openalex 技能），核验 PMID 38050110 与 40618096 的完整题录并用 Crossref 确认 DOI 可解析。
2. 补检第 3 篇：检索式 "hippocampal theta" AND "working memory"（PubMed 日期过滤 2023/12/03–2026/12/03，按日期排序），优先与已有两篇互补的角度（theta 相位编码、多项目分离、theta-gamma 耦合、因果操纵）。`;

function labelled(done: string, missing: string, next: string): string {
  return [
    done,
    "DONE_BODY",
    missing,
    "MISSING_BODY",
    next,
    "NEXT_BODY",
  ].join("\n");
}

function expectSections(text: string): void {
  const sections = splitResultSections(text);
  expect(sections.done).toContain("DONE_BODY");
  expect(sections.remaining).toContain("MISSING_BODY");
  expect(sections.next).toContain("NEXT_BODY");
  expect(sections.raw).toBeUndefined();
  expect(hasResultSections(text)).toBe(true);
}

describe("splitResultSections — real rc.4 【】 handoff", () => {
  it("splits the s2 real card into all three sections", () => {
    const sections = splitResultSections(S2_REAL_CARD);
    expect(sections.raw).toBeUndefined();
    expect(sections.done).toContain("PMID 38050110");
    expect(sections.done).toContain("docs/reports/theta_working_memory_references.md");
    expect(sections.remaining).toContain("tavily_extract");
    expect(sections.remaining).not.toContain("建议下一步");
    expect(sections.next).toContain("literature-search-europepmc");
    expect(sections.next).toContain("补检第 3 篇");
  });
});

describe("splitResultSections — supported label spellings", () => {
  it("accepts 已完成： (full-width colon)", () => {
    expectSections(labelled("已完成：", "还差什么：", "建议下一步："));
  });

  it("accepts 已完成: (ascii colon)", () => {
    expectSections(labelled("已完成:", "还差什么:", "建议下一步:"));
  });

  it("accepts 【已完成】", () => {
    expectSections(labelled("【已完成】", "【还差什么】", "【建议下一步】"));
  });

  it("accepts **已完成**", () => {
    expectSections(labelled("**已完成**", "**还差什么**", "**建议下一步**"));
  });

  it("accepts **已完成**：", () => {
    expectSections(labelled("**已完成**：", "**还差什么**：", "**建议下一步**："));
  });

  it("accepts ## 已完成 headings", () => {
    expectSections(labelled("## 已完成", "## 还差什么", "## 建议下一步"));
  });

  it("accepts ### 已完成 headings and spaces around labels", () => {
    expectSections(labelled("### 已完成 ：", "###  还差什么 :", "### 建议下一步 ："));
  });

  it("accepts a parenthetical explanation after 还差什么", () => {
    expectSections(labelled("已完成：", "还差什么（阻断原因）：", "建议下一步："));
    expectSections(labelled("【已完成】", "【还差什么(阻断原因)】", "【建议下一步】"));
  });

  it("accepts English Done / Still missing / Suggested next step", () => {
    expectSections(labelled("Done:", "Still missing:", "Suggested next step:"));
    expectSections(labelled("**Done**：", "**Still missing**：", "**Suggested next step**："));
    expectSections(labelled("## Done", "## Still missing", "## Suggested next step"));
  });
});

describe("splitResultSections — fallback keeps the whole reply", () => {
  it("returns raw when one label is missing", () => {
    const text = "已完成：找到了 3 篇。\n建议下一步：继续核验。";
    expect(splitResultSections(text)).toEqual({ raw: text });
    expect(hasResultSections(text)).toBe(false);
  });

  it("returns raw when labels are out of order", () => {
    const text = "还差什么：2 篇\n已完成：3 篇\n建议下一步：继续";
    expect(splitResultSections(text)).toEqual({ raw: text });
  });

  it("returns raw when a section is empty", () => {
    const text = "已完成：\n还差什么：2 篇\n建议下一步：继续";
    expect(splitResultSections(text)).toEqual({ raw: text });
  });

  it("does not treat ordinary prose starting with 已完成 as a label", () => {
    const text = "已完成的任务还需要审计。";
    expect(splitResultSections(text)).toEqual({ raw: text });
  });

  it("keeps an empty reply empty", () => {
    expect(splitResultSections("   ")).toEqual({ raw: "" });
  });
});
