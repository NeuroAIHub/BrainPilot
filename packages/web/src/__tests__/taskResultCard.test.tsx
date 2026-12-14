import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskRecord } from "@brainpilot/protocol";

vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) =>
      actual.translate("zh-CN", key, vars),
  };
});

vi.mock("../utils/api", () => ({
  api: { sessions: { resumeTask: vi.fn(async () => ({ resumed: true })) } },
}));

import {
  ResumeOnce,
  TaskResultCard,
  resultCardState,
  resumeTaskOnce,
  splitResultSections,
  taskCardKind,
} from "../components/chat/TaskResultCard";

const base: TaskRecord = {
  id: "task_000001",
  seq: 1,
  created_by: "principal",
  assigned_to: "librarian",
  content: "find 3 papers",
  status: "replied",
  created_at: 1,
  max_steps: 6,
  steps_used: 5,
};

const threeSections = [
  "进展：已检索 12 篇候选，核实 5 个 DOI。",
  "",
  "已完成：找到 5 篇可用文献，写入 docs/reports/x.md。",
  "还差什么：还需要补 2 篇。",
  "建议下一步：在同一专家上继续核验。",
].join("\n");

function html(task: TaskRecord): string {
  return renderToStaticMarkup(<TaskResultCard task={task} sessionId="session-1" />);
}

function finalHtml(task: TaskRecord): string {
  return renderToStaticMarkup(<TaskResultCard task={task} sessionId="session-1" showFinal />);
}

describe("task result card state", () => {
  it("renders partial and blocked handoffs but never a final result", () => {
    expect(resultCardState({ ...base, outcome: "partial", partial: true })).toBe("partial");
    expect(resultCardState({ ...base, outcome: "blocked", pseudo_blocked: true })).toBe("blocked");
    expect(resultCardState({ ...base, outcome: "final" })).toBe("hidden");
    expect(resultCardState(undefined)).toBe("hidden");
    expect(html({ ...base, outcome: "final", reply: threeSections })).toBe("");
  });

  it("splits the three labelled sections and keeps the raw text when labels are absent", () => {
    const sections = splitResultSections(threeSections);
    expect(sections.done).toContain("docs/reports/x.md");
    expect(sections.remaining).toContain("补 2 篇");
    expect(sections.next).toContain("继续核验");
    expect(splitResultSections("只有一段普通结果").raw).toBe("只有一段普通结果");
  });

  it("renders the partial card with labels and a continue button", () => {
    const markup = html({ ...base, outcome: "partial", partial: true, partial_reply: threeSections });
    expect(markup).toContain("已完成：");
    expect(markup).toContain("还差什么：");
    expect(markup).toContain("建议下一步：");
    expect(markup).toContain("继续");
    expect(markup).toContain("task-result__continue");
    expect(markup).not.toContain("预算收尾");
  });

  it("labels a pseudo-block as a budget wrap-up, not a real dead end", () => {
    const markup = html({
      ...base,
      outcome: "blocked",
      pseudo_blocked: true,
      reply: "已完成：检索了一部分。\n还差什么：预算用尽。\n建议下一步：继续。",
    });
    expect(markup).toContain("预算收尾");
    expect(markup).toContain("不是真阻断");
  });

  it("collapses a resumed task to one expandable line without a continue button", () => {
    const resumed: TaskRecord = {
      ...base,
      status: "pending",
      outcome: undefined,
      partial: undefined,
      resume_count: 1,
      partial_reply: threeSections,
    };
    expect(resultCardState(resumed)).toBe("resumed");
    // A blocked handoff retained by the runtime uses the same collapsed form.
    expect(resultCardState({
      ...base,
      status: "pending",
      outcome: undefined,
      partial: undefined,
      pseudo_blocked: undefined,
      resume_count: 1,
      partial_reply: "已完成：一部分。\n还差什么：预算。\n建议下一步：继续。",
    })).toBe("resumed");
    const markup = html(resumed);
    expect(markup).toContain("<details>");
    expect(markup).toContain("已继续");
    expect(markup).not.toContain("task-result__continue");
    // The original handoff remains available when expanded.
    expect(markup).toContain("docs/reports/x.md");
  });
});

describe("resume action", () => {
  it("calls resume once for duplicate clicks and reports the result", async () => {
    const guard = new ResumeOnce();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const resume = vi.fn(async () => {
      await gate;
      return { resumed: true };
    });

    const first = resumeTaskOnce(guard, "task_000001", "session-1", resume);
    const second = resumeTaskOnce(guard, "task_000001", "session-1", resume);
    expect(await second).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith("session-1", "task_000001");
  });

  it("surfaces a runtime refusal instead of pretending the task resumed", async () => {
    const guard = new ResumeOnce();
    await expect(resumeTaskOnce(
      guard,
      "task_000001",
      "session-1",
      async () => ({ resumed: false, reason: "not_partial" }),
    )).rejects.toThrow("not_partial");
  });
});

describe("final handoff card", () => {
  const finalTask: TaskRecord = {
    ...base,
    status: "replied",
    outcome: "final",
    reply: threeSections,
  };

  it("shows a default-collapsed final card with no continue button", () => {
    expect(taskCardKind(finalTask)).toBe("final");
    const markup = finalHtml(finalTask);
    expect(markup).toContain("task-result--final");
    expect(markup).toContain("<details>");
    expect(markup).not.toContain("<details open");
    expect(markup).toContain("已交回 · 查看结果");
    expect(markup).not.toContain("task-result__continue");
    // Expanding reveals the structured three sections.
    expect(markup).toContain("已完成：");
    expect(markup).toContain("docs/reports/x.md");
    expect(markup).toContain("还差什么：");
    expect(markup).toContain("建议下一步：");
  });

  it("falls back to the whole reply when the three labels are absent", () => {
    const markup = finalHtml({
      ...finalTask,
      reply: "整段最终结果，没有三段标签。",
    });
    expect(markup).toContain("task-result__raw");
    expect(markup).toContain("整段最终结果，没有三段标签。");
    expect(markup).not.toContain("task-result__continue");
  });

  it("prefers the final reply over an older partial retained after resume", () => {
    const markup = finalHtml({
      ...finalTask,
      resume_count: 1,
      partial_reply: "旧的部分交接内容",
    });
    expect(markup).toContain("docs/reports/x.md");
    expect(markup).not.toContain("旧的部分交接内容");
    expect(markup).not.toContain("task-result__continue");
  });

  it("leaves partial and blocked cards unchanged when showFinal is on", () => {
    const partial = finalHtml({ ...base, outcome: "partial", partial: true, partial_reply: threeSections });
    expect(partial).toContain("未完成 · 已交回");
    expect(partial).toContain("task-result__continue");
    const blocked = finalHtml({ ...base, outcome: "blocked", reply: threeSections });
    expect(blocked).toContain("已阻断");
    expect(blocked).toContain("task-result__continue");
  });
});
