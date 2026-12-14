import { describe, expect, it, vi } from "vitest";
import { createResumeTaskTool, type ToolDeps } from "../tools/system-tools.js";
import { DEFAULT_RESUME_STEPS } from "../step-budget.js";
import type { TaskRecord } from "../task-ledger.js";

function rig() {
  const task = {
    id: "task_000001",
    seq: 1,
    created_by: "principal",
    assigned_to: "librarian",
    content: "find 3 papers",
    status: "pending",
    created_at: 1,
  } as TaskRecord;
  const resumeTask = vi.fn(async () => ({ resumed: true as const, task }));
  const deps = {
    resumeTask,
    wakeAgent: vi.fn(),
  } as unknown as ToolDeps;
  return { tool: createResumeTaskTool(deps), resumeTask };
}

describe("resume_task default budget", () => {
  it("uses the shared default when additional_steps is omitted", async () => {
    const { tool, resumeTask } = rig();
    expect(tool.description).toContain(String(DEFAULT_RESUME_STEPS));
    await tool.execute({ task_id: "task_000001" });
    expect(resumeTask).toHaveBeenCalledWith(
      "task_000001",
      DEFAULT_RESUME_STEPS,
      undefined,
    );
  });

  it("still honours an explicit additional_steps value", async () => {
    const { tool, resumeTask } = rig();
    await tool.execute({ task_id: "task_000001", additional_steps: 5 });
    expect(resumeTask).toHaveBeenCalledWith("task_000001", 5, undefined);
  });

  it("falls back to the same default for an invalid value", async () => {
    const { tool, resumeTask } = rig();
    await tool.execute({ task_id: "task_000001", additional_steps: 0 });
    expect(resumeTask).toHaveBeenCalledWith(
      "task_000001",
      DEFAULT_RESUME_STEPS,
      undefined,
    );
  });
});
