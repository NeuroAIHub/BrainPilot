/**
 * Task-level soft step budget, forced partial handoff, and progress check-ins.
 *
 * One "step" is one model turn (one LLM response plus its tool calls), matching
 * OpenCode `steps` and Claude Code `maxTurns`. The counter lives on the task
 * record, not on a single provider call, so resuming a task appends budget to
 * the same history instead of starting over.
 *
 * The tracker is the synchronous decision layer: `turn_end` cannot wait on a
 * disk write, so decisions come from memory and the ledger is updated
 * best-effort. On restart the tracker rehydrates from the durable task record.
 */
import type { TaskRecord } from "./task-ledger.js";

/** Progress check-in interval (model turns). */
export const PROGRESS_INTERVAL_STEPS = 5;
/** When this many turns remain, the expert is told to start consolidating. */
export const WRAP_UP_REMAINING_STEPS = 2;
/** Default appended budget when a partial task is resumed without an override. */
export const DEFAULT_RESUME_STEPS = 12;

/**
 * Default per-expert soft budgets, in model turns.
 *
 * Rationale: the production incident used 21 librarian turns over 16m40s
 * without a handoff. Budgets must leave room to finish a real synthesis while
 * bounding the "keep verifying forever" tail:
 *  - librarian 36: ~2× the observed turns, enough for search + verification +
 *    writing one report, and the wrap-up tail starts at turn 34.
 *  - engineer / experimentalist 48: code and experiment loops need more
 *    iterations than prose, and each iteration is usually cheap.
 *  - writer 28: drafting and revision are bounded; research belongs upstream.
 *  - auditor 24: review is bounded by the artifact it inspects.
 *  - generic expert 24 / principal 20: coordination-scale work only.
 */
export const DEFAULT_STEP_BUDGETS: Readonly<Record<string, number>> = {
  librarian: 36,
  engineer: 48,
  experimentalist: 48,
  writer: 28,
  auditor: 24,
  principal: 20,
  expert: 24,
};

export function defaultStepBudget(agentName: string, role?: string): number {
  return DEFAULT_STEP_BUDGETS[agentName]
    ?? (role ? DEFAULT_STEP_BUDGETS[role] : undefined)
    ?? DEFAULT_STEP_BUDGETS.expert!;
}

/** Clamp an explicit override: integers only, 1..200. */
export function normalizeStepBudget(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return undefined;
  const int = Math.trunc(value);
  if (int < 1) return undefined;
  return Math.min(200, int);
}

export const WRAP_UP_NOTICE = (remaining: number): string =>
  `[SYSTEM-MESSAGE:step-budget] You have ${remaining} model turns left on this task. ` +
  `Start consolidating now: stop opening new searches or branches, keep only verification that can finish this turn, ` +
  `and move toward the deliverable. The next turn is your final handoff. [/SYSTEM-MESSAGE]`;

export const FINAL_STEP_INSTRUCTION = (taskId: string): string =>
  `[SYSTEM-MESSAGE:step-budget-final] This is the final step. Tools other than complete_task are unavailable. ` +
  `Do not call any other tool. Return your best current result now in exactly three sections, using these labels:\n` +
  `已完成：\n<what is actually done, with numbers and artifact paths>\n` +
  `还差什么：\n<what is still missing or unverified>\n` +
  `建议下一步：\n<the concrete next action, and who can do it>\n` +
  `Then call complete_task(task_id="${taskId}", outcome="partial", reply="<the three sections plus artifact paths>"). ` +
  `If complete_task is unavailable or fails, write the three sections as your final message; the runtime will hand them back as partial. ` +
  `Never claim the task is final. [/SYSTEM-MESSAGE]`;

export const PROGRESS_CHECK_IN = (step: number, maxSteps: number): string =>
  `[SYSTEM-MESSAGE:task-progress] Progress check-in at step ${step}/${maxSteps}. ` +
  `Call report_progress now with ONE sentence describing what you have already done and concrete numbers ` +
  `(for example "已找到 5 篇候选，正在核验 DOI"). Do not describe intentions or tool names. [/SYSTEM-MESSAGE]`;

export type BudgetDecisionKind = "normal" | "progress" | "wrap-up" | "final";

export interface TurnBudgetDecision {
  taskId: string;
  agent: string;
  used: number;
  max: number;
  remaining: number;
  kind: BudgetDecisionKind;
  /** Follow-up message to inject; absent when no new turn is needed. */
  followUp?: string;
  /** When present, only these tools may be declared on the next turn. */
  allowedTools?: string[];
  /** True on the last affordable turn (host auto-completes partial after it). */
  final: boolean;
}

interface BudgetState {
  used: number;
  max: number;
  /** Resume generation this state was synced at; budget may grow only then. */
  resumeCount: number;
  wrapUpNoticeInjectedAt?: number;
  finalInjectedAt?: number;
  /** Budget generation whose final instruction was already injected. */
  finalInjectedForMax?: number;
  progressReportedAt?: number;
}

export interface BudgetSnapshot {
  taskId: string;
  used: number;
  max: number;
  remaining: number;
  progressDue: boolean;
  wrappingUp: boolean;
}

/**
 * Per-session budget tracker. One instance per `SessionEntry`; task identity
 * (not agent identity) owns the counter.
 */
export class StepBudgetTracker {
  private readonly states = new Map<string, BudgetState>();

  constructor(private readonly ledger: {
    pendingAssignedTo(agent: string): TaskRecord[];
    get(taskId: string): TaskRecord | undefined;
    recordSteps(taskId: string, steps: number): Promise<TaskRecord | undefined>;
    markWrapUpNotice(taskId: string, step: number): Promise<void>;
    markFinalNotice(taskId: string, step: number): Promise<void>;
  }) {}

  /** Seed/refresh memory from durable records (create, resume, restore). */
  hydrate(tasks: readonly TaskRecord[]): void {
    for (const task of tasks) this.ensure(task);
  }

  ensure(task: TaskRecord): BudgetState {
    let state = this.states.get(task.id);
    if (!state) {
      const max = Math.max(1, task.max_steps ?? defaultStepBudget(task.assigned_to));
      state = {
        used: Math.max(0, task.steps_used ?? 0),
        max,
        resumeCount: task.resume_count ?? 0,
      };
      this.states.set(task.id, state);
      return state;
    }
    // A resume is the only event allowed to grow the budget in place; an
    // explicit wrap-up shrink must not be reverted on the next turn.
    if ((task.resume_count ?? 0) !== state.resumeCount) {
      state.resumeCount = task.resume_count ?? 0;
      if (task.max_steps !== undefined && task.max_steps > state.max && task.status === "pending") {
        state.max = task.max_steps;
      }
    }
    if (task.steps_used !== undefined && task.steps_used > state.used) {
      state.used = task.steps_used;
    }
    return state;
  }

  /** The task an agent's next turn belongs to: its oldest pending assignment. */
  currentTask(agent: string): TaskRecord | undefined {
    return this.ledger.pendingAssignedTo(agent)[0];
  }

  snapshot(agent: string): BudgetSnapshot | undefined {
    const task = this.currentTask(agent);
    if (!task) return undefined;
    const state = this.ensure(task);
    return {
      taskId: task.id,
      used: state.used,
      max: state.max,
      remaining: Math.max(0, state.max - state.used),
      progressDue: this.isProgressDue(task, state),
      wrappingUp: task.wrap_up_requested === true || state.max - state.used <= 1,
    };
  }

  private isProgressDue(task: TaskRecord, state: BudgetState): boolean {
    if (state.used <= 0 || state.used % PROGRESS_INTERVAL_STEPS !== 0) return false;
    return state.progressReportedAt !== state.used && task.status === "pending";
  }

  /**
   * Advance the counter after one completed model turn and decide what the next
   * turn should be. Idempotent per (task, used): the same turn_end replayed
   * cannot double-count because callers pass the observed turn count.
   */
  noteTurnEnd(agent: string): TurnBudgetDecision | undefined {
    const task = this.currentTask(agent);
    if (!task) return undefined;
    const state = this.ensure(task);
    state.used += 1;
    void this.ledger.recordSteps(task.id, state.used).catch(() => {});
    const remaining = Math.max(0, state.max - state.used);
    const forceFinal = task.wrap_up_requested === true;

    if (forceFinal || remaining <= 1) {
      // One final instruction per budget generation: after it is injected, the
      // following turn is the last one and must not queue another. A resume
      // raises `max`, which authorizes a new final instruction.
      const shouldInject = state.finalInjectedForMax !== state.max && remaining > 0;
      if (shouldInject) {
        state.finalInjectedForMax = state.max;
        state.finalInjectedAt = state.used;
        void this.ledger.markFinalNotice(task.id, state.used).catch(() => {});
      }
      return {
        taskId: task.id,
        agent,
        used: state.used,
        max: state.max,
        remaining,
        kind: "final",
        final: true,
        allowedTools: ["complete_task"],
        ...(shouldInject ? { followUp: FINAL_STEP_INSTRUCTION(task.id) } : {}),
      };
    }

    if (remaining === WRAP_UP_REMAINING_STEPS && state.wrapUpNoticeInjectedAt !== state.used) {
      state.wrapUpNoticeInjectedAt = state.used;
      void this.ledger.markWrapUpNotice(task.id, state.used).catch(() => {});
      return {
        taskId: task.id,
        agent,
        used: state.used,
        max: state.max,
        remaining,
        kind: "wrap-up",
        final: false,
        followUp: WRAP_UP_NOTICE(remaining),
      };
    }

    if (this.isProgressDue(task, state)) {
      return {
        taskId: task.id,
        agent,
        used: state.used,
        max: state.max,
        remaining,
        kind: "progress",
        final: false,
      };
    }

    return {
      taskId: task.id,
      agent,
      used: state.used,
      max: state.max,
      remaining,
      kind: "normal",
      final: false,
    };
  }

  /** Report context for one agent (injected into the task-context block). */
  render(agent: string): string {
    const task = this.currentTask(agent);
    if (!task) return "";
    const state = this.ensure(task);
    const remaining = Math.max(0, state.max - state.used);
    const lines = [
      `<task_budget task_id="${task.id}" steps_used="${state.used}" max_steps="${state.max}" remaining="${remaining}">`,
      `You have used ${state.used} of ${state.max} model turns on this task (${remaining} left). A turn is one model response including its tool calls.`,
    ];
    if (remaining <= WRAP_UP_REMAINING_STEPS) {
      lines.push(
        `Start consolidating: stop expanding scope, preserve artifact paths, and prepare the 已完成 / 还差什么 / 建议下一步 handoff. ` +
          `When budget reaches zero the runtime hands your best current result back as partial; the same expert can be resumed with more budget.`,
      );
    }
    if (this.isProgressDue(task, state)) {
      lines.push(PROGRESS_CHECK_IN(state.used, state.max));
    }
    lines.push("</task_budget>");
    return lines.join("\n");
  }

  /** True when report_progress belongs to a real due check-in. */
  progressDue(agent: string): boolean {
    const task = this.currentTask(agent);
    if (!task) return false;
    return this.isProgressDue(task, this.ensure(task));
  }

  /** Clear the check-in flag once the expert actually reported. */
  noteProgressReported(agent: string): void {
    const task = this.currentTask(agent);
    if (!task) return;
    const state = this.ensure(task);
    state.progressReportedAt = state.used;
  }

  /** Mark early wrap-up requested (task record already updated). */
  requestWrapUp(task: TaskRecord): void {
    const state = this.ensure(task);
    // The next turn is final even when many turns nominally remain.
    state.max = Math.min(state.max, state.used + 1);
  }

  /**
   * True after the run reached its final step without a reply. The host then
   * persists the last assistant text as a partial handoff.
   */
  shouldFallbackToPartial(agent: string): TaskRecord | undefined {
    const task = this.currentTask(agent);
    if (!task) return undefined;
    const state = this.ensure(task);
    return state.used >= state.max || task.wrap_up_requested === true ? task : undefined;
  }
}

/** Extract workspace-looking paths from a free-text reply (best effort). */
export function extractReplyArtifacts(reply: string, limit = 20): string[] {
  const paths = new Set<string>();
  const re = /(?:^|[\s("'`])((?:docs|scripts|results|assets|data|artifacts)\/[A-Za-z0-9._\-/]+)/g;
  for (const match of reply.matchAll(re)) {
    const path = match[1]?.trim();
    if (path && !path.endsWith("/") && paths.size < limit) paths.add(path);
  }
  return [...paths];
}

/**
 * Build the forced three-section partial reply. Never invents findings: the
 * `已完成` section is the model's own last text, and the remaining sections say
 * explicitly that the work stopped at the budget boundary.
 */
export function buildPartialReply(lastText: string | undefined, task: TaskRecord): string {
  const text = (lastText ?? "").trim();
  const hasSections = /已完成[:：]/.test(text) && /还差什么[:：]/.test(text) && /建议下一步[:：]/.test(text);
  if (hasSections) return text;
  const done = text || "预算用尽前没有产出可交付文本。";
  return [
    "已完成：",
    done,
    "",
    "还差什么：",
    `任务 ${task.id} 在步数预算内没有完成最终交付（未调用 complete_task 声明 final）。以上是停点前的最好结果，可能仍有未核验内容或未写出的文件。`,
    "",
    "建议下一步：",
    `请用户确认是否继续。续做会在同一专家、同一上下文上追加预算，保留已读材料与已写文件，不重复已完成的检索。`,
  ].join("\n");
}
