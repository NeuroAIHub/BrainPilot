import type { TaskRecord } from "@brainpilot/protocol";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/**
 * True when the runtime recorded more model turns than the task budget.
 * The host deliberately stops clamping `steps_used`, so the UI must show the
 * overrun instead of hiding it behind `min(used, max)`.
 */
export function isOverStepBudget(task: TaskRecord | undefined): boolean {
  return task?.max_steps !== undefined && (task.steps_used ?? 0) > task.max_steps;
}

/**
 * Collapsed expert-group summary for one agent. Over-budget tasks say so
 * explicitly ("已用 3 / 1 步 · 超出预算") rather than presenting a normal
 * `used / max` pair that looks impossible.
 */
export function expertGroupStepSummary(
  task: TaskRecord | undefined,
  agent: string,
  t: Translate,
): string {
  if (task?.max_steps === undefined) {
    return t("chat.expertGroup.summaryAgent", { agent });
  }
  const vars = { agent, used: task.steps_used ?? 0, max: task.max_steps };
  return isOverStepBudget(task)
    ? t("chat.expertGroup.summaryStepsOverBudget", vars)
    : t("chat.expertGroup.summarySteps", vars);
}
