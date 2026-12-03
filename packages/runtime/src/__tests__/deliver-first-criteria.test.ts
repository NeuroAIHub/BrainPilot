import { describe, expect, it } from "vitest";
import {
  DELIVER_FIRST_BLOCK_MESSAGE,
  DELIVER_MIN_NON_WHITESPACE_CHARS,
  DeliverFirstGuard,
  isDeliveryText,
} from "../deliver-first.js";

// Real rc.4 principal text at 2026-12-03T05:22:01Z. It cleared the rc.4 guard
// even though the expert's result had not been delivered.
const PROCESS_NOTE_0522 =
  "文件已核验存在且结构完整。现在读取审计流程的 PI 参考与请求模板。";

// Real rc.4 principal delivery at 2026-12-03T05:23:15Z (the UI-added
// "BrainPilot" header is removed). This is the text that must clear the guard.
// It has one "已完成：" section but no "建议下一步：", so it passes on substance,
// not on the three-label rule.
const DELIVERY_0523 = `librarian 已完成文献检索与综述写作。现在先把结果交付给您，随后派 auditor 独立核验引用。

已完成：检索 2022–2025 年“海马 theta 振荡 × 工作记忆”文献（OpenAlex/Crossref/PubMed），精选 3 篇互补论文，撰写中文综述段落，并保存参考文献文件：theta_working_memory_refs.md（含综述、3 条参考文献、检索来源说明，文件名含 theta）。

入选 3 篇（均为 2023–2024 年同行评审期刊论文）：

Daume et al., 2024, Nature — 人类颅内单神经元记录：海马 theta–gamma 相位–幅值耦合反映工作记忆负载与表征质量
Etter et al., 2023, Nature Communications — 小鼠光遗传因果证据：消除海马 theta 损害记忆提取，但空间—时间编码完好
Su et al., 2024, Neuroscience Bulletin — 人类 SEEG：序列工作记忆中海马 theta 功率与前额叶–海马 theta 同步随记忆精度增强

三篇覆盖小鼠因果操控 × 人类环路记录 × 人类单神经元机制，互补性强。

还差：引用真实性与元数据准确性尚需独立核验。下一步我现在就把参考文献与综述交给 auditor 核验（DOI 解析、元数据比对、综述描述与论文原文一致性），通过后即为最终交付。`;

const HANDOFF = {
  reply: "已完成：找到 3 篇。\n还差什么：引用核验。\n建议下一步：审计。\n报告：docs/reports/theta_working_memory_refs.md",
};

function armedGuard(): DeliverFirstGuard {
  const guard = new DeliverFirstGuard();
  guard.arm(HANDOFF);
  return guard;
}

describe("deliver-first delivery criteria (real rc.4 texts)", () => {
  it("does NOT clear the guard on the 05:22:01 process note", () => {
    const guard = armedGuard();
    expect(PROCESS_NOTE_0522.replace(/\s+/g, "").length)
      .toBeLessThan(DELIVER_MIN_NON_WHITESPACE_CHARS);
    guard.noteUserFacingText(PROCESS_NOTE_0522);
    expect(guard.hasDelivered()).toBe(false);
    expect(guard.blockReason("dispatch_task")).toBe(DELIVER_FIRST_BLOCK_MESSAGE);
    expect(guard.blockReason("ask_user")).toBe(DELIVER_FIRST_BLOCK_MESSAGE);
  });

  it("clears the guard on the 05:23:15 real delivery", () => {
    const guard = armedGuard();
    guard.noteUserFacingText(DELIVERY_0523);
    expect(guard.hasDelivered()).toBe(true);
    expect(guard.blockReason("dispatch_task")).toBeUndefined();
    expect(guard.blockReason("ask_user")).toBeUndefined();
  });
});

describe("deliver-first delivery criteria — individual signals", () => {
  it("accepts a text that names an artifact path from the expert reply", () => {
    const guard = armedGuard();
    guard.noteUserFacingText("结果已写入 docs/reports/theta_working_memory_refs.md，请查收。");
    expect(guard.hasDelivered()).toBe(true);
  });

  it("accepts a text that carries all three handoff labels", () => {
    const guard = new DeliverFirstGuard();
    guard.arm({ reply: "没有路径" });
    guard.noteUserFacingText("【已完成】找到 3 篇。\n【还差什么】引用核验。\n【建议下一步】派 auditor。");
    expect(guard.hasDelivered()).toBe(true);
  });

  it("uses the non-whitespace threshold only when no stronger signal exists", () => {
    expect(isDeliveryText("交".repeat(DELIVER_MIN_NON_WHITESPACE_CHARS - 1))).toBe(false);
    expect(isDeliveryText("交".repeat(DELIVER_MIN_NON_WHITESPACE_CHARS))).toBe(true);
    // Whitespace does not count toward substance.
    expect(isDeliveryText("交 ".repeat(Math.floor(DELIVER_MIN_NON_WHITESPACE_CHARS / 2)))).toBe(false);
  });

  it("empty or whitespace-only text never clears the guard", () => {
    const guard = armedGuard();
    guard.noteUserFacingText("   \n\t ");
    expect(guard.hasDelivered()).toBe(false);
  });
});

describe("deliver-first guard scope", () => {
  it("also blocks resume_task before delivery", () => {
    const guard = armedGuard();
    expect(guard.blockReason("resume_task")).toBe(DELIVER_FIRST_BLOCK_MESSAGE);
    guard.noteUserFacingText(DELIVERY_0523);
    expect(guard.blockReason("resume_task")).toBeUndefined();
  });

  it("only blocks coordination tools; read-only tools stay allowed", () => {
    const guard = armedGuard();
    expect(guard.blockReason("read")).toBeUndefined();
    expect(guard.blockReason("bash")).toBeUndefined();
    expect(guard.blockReason("list_files")).toBeUndefined();
  });

  it("a new user turn disarms the guard and forgets the previous handoff", () => {
    const guard = armedGuard();
    guard.disarm();
    expect(guard.isArmed()).toBe(false);
    expect(guard.blockReason("dispatch_task")).toBeUndefined();
    // A user saying "继续" starts a fresh turn; its resume_task is never blocked.
    expect(guard.blockReason("resume_task")).toBeUndefined();
    // Re-arming without handoff data does not inherit the old paths.
    guard.arm();
    guard.noteUserFacingText("结果已写入 docs/reports/theta_working_memory_refs.md。");
    expect(guard.hasDelivered()).toBe(false);
  });
});
