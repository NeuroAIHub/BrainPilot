import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../task-ledger.js";
import {
  FINAL_STEP_INSTRUCTION,
  PROGRESS_INTERVAL_STEPS,
  StepBudgetTracker,
  buildPartialReply,
  defaultStepBudget,
  extractReplyArtifacts,
  normalizeStepBudget,
} from "../step-budget.js";

function task(over: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: "task_000001",
    seq: 1,
    created_by: "principal",
    assigned_to: "librarian",
    content: "find 3 papers",
    status: "pending",
    created_at: 1,
    ...over,
  };
}

function ledgerWith(initial: TaskRecord[]) {
  const tasks = new Map(initial.map((item) => [item.id, item]));
  return {
    pendingAssignedTo(agent: string) {
      return [...tasks.values()].filter((item) => item.assigned_to === agent && item.status === "pending");
    },
    get(taskId: string) {
      return tasks.get(taskId);
    },
    async recordSteps(taskId: string, steps: number) {
      const current = tasks.get(taskId);
      if (current) current.steps_used = steps;
      return current;
    },
    async markWrapUpNotice(taskId: string, step: number) {
      void taskId;
      void step;
    },
    async markFinalNotice(taskId: string, step: number) {
      void taskId;
      void step;
    },
  };
}

describe("step budget defaults", () => {
  it("gives retrieval experts a larger budget than the generic expert", () => {
    expect(defaultStepBudget("librarian")).toBeGreaterThan(defaultStepBudget("expert"));
    expect(defaultStepBudget("writer")).toBeGreaterThan(0);
    expect(normalizeStepBudget(0)).toBeUndefined();
    expect(normalizeStepBudget("7")).toBe(7);
    expect(normalizeStepBudget(999)).toBe(200);
  });
});

describe("StepBudgetTracker", () => {
  it("tells the expert to consolidate with two steps left", () => {
    const tracker = new StepBudgetTracker(ledgerWith([task({ max_steps: 4, steps_used: 0 })]));
    expect(tracker.noteTurnEnd("librarian")?.kind).toBe("normal");
    const notice = tracker.noteTurnEnd("librarian");
    expect(notice).toMatchObject({ kind: "wrap-up", used: 2, remaining: 2, final: false });
    expect(notice?.followUp).toContain("2 model turns left");
  });

  it("restricts the final step to complete_task and never injects a sixth turn", () => {
    const tracker = new StepBudgetTracker(ledgerWith([task({ max_steps: 3, steps_used: 0 })]));
    expect(tracker.noteTurnEnd("librarian")?.kind).toBe("wrap-up");
    const final = tracker.noteTurnEnd("librarian");
    expect(final).toMatchObject({ kind: "final", allowedTools: ["complete_task"], final: true });
    expect(final?.followUp).toBe(FINAL_STEP_INSTRUCTION("task_000001"));
    const last = tracker.noteTurnEnd("librarian");
    expect(last).toMatchObject({ kind: "final", used: 3, remaining: 0 });
    expect(last?.followUp).toBeUndefined();
    expect(tracker.shouldFallbackToPartial("librarian")?.id).toBe("task_000001");
  });

  it("flags a progress check-in at the interval and clears it after reporting", () => {
    const tracker = new StepBudgetTracker(ledgerWith([task({ max_steps: 20 })]));
    for (let step = 1; step < PROGRESS_INTERVAL_STEPS; step += 1) {
      expect(tracker.noteTurnEnd("librarian")?.kind).not.toBe("progress");
    }
    expect(tracker.noteTurnEnd("librarian")?.kind).toBe("progress");
    expect(tracker.progressDue("librarian")).toBe(true);
    expect(tracker.render("librarian")).toContain("Progress check-in at step 5/20");
    tracker.noteProgressReported("librarian");
    expect(tracker.progressDue("librarian")).toBe(false);
  });

  it("turns a wrap-up request into an immediate final step", () => {
    const initial = task({ max_steps: 12, steps_used: 3 });
    const tracker = new StepBudgetTracker(ledgerWith([initial]));
    tracker.requestWrapUp(initial);
    expect(tracker.noteTurnEnd("librarian")?.kind).toBe("final");
  });
});

describe("partial handoff text", () => {
  it("uses the model's own last text and labels the missing work", () => {
    const reply = buildPartialReply("已找到 5 篇候选并核验了 3 个 DOI。", task());
    expect(reply).toContain("已完成：");
    expect(reply).toContain("已找到 5 篇候选");
    expect(reply).toContain("还差什么：");
    expect(reply).toContain("建议下一步：");
    expect(reply).not.toContain("outcome=final");
  });

  it("keeps a model-authored three-section reply", () => {
    const authored = "已完成：5 篇\n还差什么：2 篇\n建议下一步：续做";
    expect(buildPartialReply(authored, task())).toBe(authored);
  });

  it("extracts workspace artifact paths without inventing others", () => {
    expect(extractReplyArtifacts("报告在 docs/reports/a.md，数据在 results/b.csv。"))
      .toEqual(["docs/reports/a.md", "results/b.csv"]);
  });
});
