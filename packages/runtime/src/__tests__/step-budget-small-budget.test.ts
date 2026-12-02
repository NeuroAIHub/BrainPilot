import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../task-ledger.js";
import {
  FINAL_STEP_INSTRUCTION,
  MIN_PROGRESS_INTERVAL_STEPS,
  PROGRESS_INTERVAL_STEPS,
  SMALL_BUDGET_MAX_STEPS,
  StepBudgetTracker,
  extractHandoffProgress,
  progressIntervalSteps,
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
    async markWrapUpNotice() {},
    async markFinalNotice() {},
  };
}

describe("small-budget progress interval", () => {
  it("halves the interval at or below 8 steps and floors it at 2", () => {
    expect(SMALL_BUDGET_MAX_STEPS).toBe(8);
    expect(MIN_PROGRESS_INTERVAL_STEPS).toBe(2);
    expect(progressIntervalSteps(2)).toBe(2);
    expect(progressIntervalSteps(3)).toBe(2);
    expect(progressIntervalSteps(5)).toBe(2);
    expect(progressIntervalSteps(6)).toBe(3);
    expect(progressIntervalSteps(8)).toBe(4);
    expect(progressIntervalSteps(9)).toBe(PROGRESS_INTERVAL_STEPS);
    expect(progressIntervalSteps(36)).toBe(PROGRESS_INTERVAL_STEPS);
  });

  it("asks for a check-in before the final step on a 6-step budget", () => {
    const tracker = new StepBudgetTracker(ledgerWith([task({ max_steps: 6 })]));
    const kinds = [1, 2, 3, 4, 5].map(() => tracker.noteTurnEnd("librarian")?.kind);
    // used=3 is the halved interval; used=4 is the wrap-up notice; used=5 is final.
    expect(kinds).toEqual(["normal", "normal", "progress", "wrap-up", "final"]);
    expect(tracker.snapshot("librarian")?.progressDue).toBe(false);
  });

  it("combines a due progress check-in with the final instruction", () => {
    const tracker = new StepBudgetTracker(ledgerWith([task({ max_steps: 5 })]));
    tracker.noteTurnEnd("librarian"); // 1
    tracker.noteTurnEnd("librarian"); // 2 progress
    tracker.noteTurnEnd("librarian"); // 3
    const final = tracker.noteTurnEnd("librarian"); // 4, remaining 1, 4 % 2 === 0
    expect(final).toMatchObject({ kind: "final", final: true, used: 4 });
    expect(final?.followUp).toBe(FINAL_STEP_INSTRUCTION("task_000001"));
    expect(final?.followUp).toContain("进展：");
    expect(final?.followUp).toContain("concrete number");
  });
});

describe("handoff progress extraction", () => {
  it("returns only the model's own progress sentence", () => {
    const reply = [
      "进展：已检索 12 篇候选，核实 5 个 DOI。",
      "",
      "已完成：找到 5 篇可用文献。",
      "还差什么：还需要补 2 篇。",
      "建议下一步：在同一专家上续做。",
    ].join("\n");
    expect(extractHandoffProgress(reply)).toBe("已检索 12 篇候选，核实 5 个 DOI。");
    expect(FINAL_STEP_INSTRUCTION("task_000001")).toContain("进展：");
  });

  it("falls back to a numbered sentence from 已完成, never an invented one", () => {
    const reply = "已完成：已检索 12 篇候选并核实 5 个 DOI。\n还差什么：补 2 篇。\n建议下一步：继续。";
    expect(extractHandoffProgress(reply)).toBe("已检索 12 篇候选并核实 5 个 DOI。");
  });

  it("returns undefined instead of inventing a summary", () => {
    expect(extractHandoffProgress("已完成：没有进展数字。\n还差什么：无。\n建议下一步：无。")).toBeUndefined();
    expect(extractHandoffProgress("进展：")).toBeUndefined();
    expect(extractHandoffProgress("进展：" + "x".repeat(281))).toBeUndefined();
  });
});

describe("blocked handoff retention", () => {
  it("keeps the blocked three-section text across a resume", async () => {
    const { TaskLedger } = await import("../task-ledger.js");
    const ledger = new TaskLedger("s1");
    const dispatched = await ledger.dispatch("principal", "librarian", "find papers", { maxSteps: 1 });
    const blocked = "已完成：检索了一部分。\n还差什么：预算收尾。\n建议下一步：继续。";
    await ledger.complete(dispatched.id, "librarian", blocked, { outcome: "blocked", pseudoBlocked: true });
    expect((await ledger.get(dispatched.id))?.partial_reply).toBe(blocked);
    const resumed = await ledger.resume(dispatched.id, "principal", { additionalSteps: 4 });
    expect(resumed.resumed).toBe(true);
    const record = await ledger.get(dispatched.id);
    expect(record?.status).toBe("pending");
    expect(record?.reply).toBeUndefined();
    expect(record?.partial_reply).toBe(blocked);
  });
});
