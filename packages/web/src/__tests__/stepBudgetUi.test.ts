import { describe, expect, it } from "vitest";
import type { TaskRecord } from "@brainpilot/protocol";
import { applyTaskStateEdge } from "../contexts/SessionContext";
import { reduceMessagesForEvent } from "../contexts/messageReducer";
import type { ChatMessage } from "../contracts/backend";
import {
  expertGroupStepSummary,
  isOverStepBudget,
} from "../components/chat/expertGroupSummary";
import { translate } from "../i18n/translate";

const base: TaskRecord = {
  id: "task_000001",
  seq: 1,
  created_by: "principal",
  assigned_to: "librarian",
  content: "find 3 papers",
  status: "pending",
  created_at: 1,
  max_steps: 36,
  steps_used: 0,
};

describe("task ledger UI state", () => {
  it("merges created/updated/replied edges and replaces on snapshot", () => {
    let tasks = applyTaskStateEdge([], { op: "created", task: base });
    expect(tasks).toHaveLength(1);
    tasks = applyTaskStateEdge(tasks, { op: "updated", task: { ...base, steps_used: 5 } });
    expect(tasks[0]!.steps_used).toBe(5);
    tasks = applyTaskStateEdge(tasks, {
      op: "replied",
      task: { ...base, status: "replied", partial: true, outcome: "partial", steps_used: 36 },
    });
    expect(tasks[0]).toMatchObject({ status: "replied", partial: true, outcome: "partial" });
    tasks = applyTaskStateEdge(tasks, { op: "snapshot", tasks: [{ ...base, seq: 2, id: "task_000002" }] });
    expect(tasks.map((task) => task.id)).toEqual(["task_000002"]);
  });

  it("shows an over-budget task honestly instead of clamping steps to the budget", () => {
    const over = { ...base, steps_used: 3, max_steps: 1 };
    expect(isOverStepBudget(over)).toBe(true);
    const zh = (key: string, vars?: Record<string, string | number>) =>
      translate("zh-CN", key, vars);
    expect(expertGroupStepSummary(over, "librarian", zh))
      .toBe("librarian · 已用 3 / 1 步 · 超出预算");
    // The ledger edge keeps the observed count; the UI must not re-clamp it.
    const tasks = applyTaskStateEdge([], { op: "updated", task: over });
    expect(tasks[0]!.steps_used).toBe(3);
    expect(expertGroupStepSummary(base, "librarian", zh))
      .toBe("librarian · 已用 0 / 36 步");
  });

  it("turns a task_progress event into one quiet progress row", () => {
    const event = {
      type: "CUSTOM",
      name: "task_progress",
      value: {
        task_id: "task_000001",
        agent: "librarian",
        step: 5,
        max_steps: 36,
        summary: "已找到 5 篇候选，正在核验 DOI",
        created_at: 1_700_000_000_000,
      },
      timestamp: new Date(1_700_000_000_000).toISOString(),
    } as unknown as Parameters<typeof reduceMessagesForEvent>[1];
    const messages: ChatMessage[] = reduceMessagesForEvent([], event);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      kind: "progress",
      agent: "librarian",
      content: "已找到 5 篇候选，正在核验 DOI",
      progressStep: 5,
      progressMax: 36,
    });
    // Replay is idempotent (same task+step id).
    expect(reduceMessagesForEvent(messages, event)).toHaveLength(1);

    // SSE envelopes are deep-camelized; the reducer must accept that spelling.
    const camel = {
      type: "CUSTOM",
      name: "task_progress",
      value: {
        taskId: "task_000001",
        agent: "librarian",
        step: 5,
        maxSteps: 36,
        summary: "已找到 5 篇候选，正在核验 DOI",
        createdAt: 1_700_000_000_000,
      },
    } as unknown as Parameters<typeof reduceMessagesForEvent>[1];
    const fromCamel = reduceMessagesForEvent([], camel);
    expect(fromCamel[0]).toMatchObject({ kind: "progress", progressStep: 5, progressMax: 36 });
  });
});
