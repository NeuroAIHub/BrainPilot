import { describe, expect, it } from "vitest";
import { isSubstantiveScientificExecutionRequest as execution } from "../extensions/principal-workflow-guard.js";

describe("distinguish a document lookup from file analysis", () => {
  it.each([
    "只查规范，不用做分析。",
    "给我 run-02 的 BIDS 事件表规范，不需要运行统计分析。",
    "run-01 和 run-02 有相同的任务设计吗？只查文档，不分析这些文件。",
    "有一张 run-01 的事件表，我还没做分析，想找一条官方依据。",
    "查阅规范，不要分析 task-test_run-01_events.tsv。",
    "Only check the BIDS specification for these files. Do not analyze them.",
    "Please cite the events standard for run-02. No analysis required.",
    "Do not process this dataset. Find the applicable BIDS rule in the documentation.",
    "Cite the documentation for run-02. Don't run an analysis.",
  ])("does not require delegation for %s", text => expect(execution(text)).toBe(false));

  it.each([
    "先查规范再按这批文件做分析。",
    "不用训练模型，但请分析这些文件并复核结果。",
    "查看规范，然后对这批文件做统计分析。",
    "解释事件表规范，再分析这些文件。",
    "请运行分析，检查 run-01 的结果。",
    "Check the BIDS standard, then analyze these files.",
    "Do not train a model. Analyze the attached dataset.",
    "Do not process the old dataset. Then run a statistical analysis for run-02.",
    "Check these files against the standard.",
    "Run the analysis on run-01.",
  ])("preserves a genuine execution task for %s", text => expect(execution(text)).toBe(true));
});
