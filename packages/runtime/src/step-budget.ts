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
import { hasResultSections } from "@brainpilot/protocol";
import type { TaskRecord } from "./task-ledger.js";

/** Progress check-in interval (model turns) for a normal budget. */
export const PROGRESS_INTERVAL_STEPS = 5;
/** At or below this budget the interval halves so a summary lands before the final step. */
export const SMALL_BUDGET_MAX_STEPS = 8;
/** Never ask more often than every other turn, even for a tiny budget. */
export const MIN_PROGRESS_INTERVAL_STEPS = 2;
/** Default appended budget when a partial task is resumed without an override. */
export const DEFAULT_RESUME_STEPS = 12;
/**
 * Progress interval for a task budget. A small budget (<= 8 turns) halves its
 * interval so at least one check-in lands before the final instruction; the
 * floor of 2 keeps the expert from spending every turn on progress reports.
 */
export function progressIntervalSteps(maxSteps: number): number {
  const max = Math.max(1, Math.trunc(maxSteps));
  return max <= SMALL_BUDGET_MAX_STEPS
    ? Math.max(MIN_PROGRESS_INTERVAL_STEPS, Math.floor(max / 2))
    : PROGRESS_INTERVAL_STEPS;
}
/** When this many turns remain, the expert is told to start consolidating. */
export const WRAP_UP_REMAINING_STEPS = 2;
/**
 * Model turns tolerated AFTER the final instruction before the host aborts the
 * run. Two over-budget turns are allowed so a slow provider can still settle the
 * final `complete_task`; the third proves the model is ignoring the handoff and
 * the host stops it. The abort path then writes one fallback partial.
 */
export const MAX_FINAL_OVERRUN_TURNS = 2;
/**
 * Tools the expert may still call on the final handoff turn. Writers need to
 * save already-produced work before handing back, so the two Pi file-write
 * tools stay available. Retrieval, MCP, delegation, and trace tools do not:
 * the final turn must consolidate, not open new work.
 */
export const FINAL_STEP_ALLOWED_TOOLS: readonly string[] = ["complete_task", "write", "edit"];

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
  `[SYSTEM-MESSAGE:step-budget-final] This is the final step. All tools except complete_task and the file-writing tools write/edit have been withdrawn, ` +
  `including any mcp__* external tools. ` +
  `You may save your already-produced result to the workspace with write/edit first, then call complete_task. ` +
  `A "Tool ... not found" / "not available" result means the tool is unavailable by budget design — this is NOT an ` +
  `environment failure. Do not retry it, do not investigate the toolset, and do not open another turn: hand back directly. ` +
  `Before the three sections, write exactly one progress line of your own: "进展：<one sentence with a concrete number>" ` +
  `(for example "进展：已检索 12 篇候选，核实 5 个 DOI"). Then return your best current result in exactly three sections, using these labels:\n` +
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
  /**
   * True when the model kept producing turns well past the final instruction.
   * The host must abort the run and persist one fallback partial.
   */
  hardStop?: boolean;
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
  /** One-shot latch so a failing abort cannot re-trigger every turn. */
  hardStopIssued?: boolean;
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
    // Counts are cumulative, but a resumed assignment needs fresh one-shot
    // notices even when a second early handoff shrinks it to the same limit.
    const generation = task.resume_count ?? 0;
    if (generation < state.resumeCount) return state;
    if (generation > state.resumeCount) {
      state = {
        used: state.used,
        max: Math.max(1, task.max_steps ?? state.max),
        resumeCount: generation,
      };
      this.states.set(task.id, state);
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
    const interval = progressIntervalSteps(state.max);
    if (state.used <= 0 || state.used % interval !== 0) return false;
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
      //
      // The instruction MUST also go out when `remaining` is already 0: that is
      // exactly the "先交付" click at 0 used steps (or a run that crossed the
      // budget inside one tool loop). Suppressing it there left the model with
      // only a vanishing toolset and no explanation.
      const shouldInject = state.finalInjectedForMax !== state.max;
      if (shouldInject) {
        state.finalInjectedForMax = state.max;
        state.finalInjectedAt = state.used;
        void this.ledger.markFinalNotice(task.id, state.used).catch(() => {});
      }
      // Count turns produced after the final instruction went out. The final
      // handoff turn itself is overrun #1; three past it means the model is
      // ignoring both the withdrawn tools and the instruction.
      const overrunTurns = state.finalInjectedAt === undefined
        ? 0
        : state.used - state.finalInjectedAt;
      const hardStop = state.finalInjectedForMax === state.max
        && !state.hardStopIssued
        && overrunTurns > MAX_FINAL_OVERRUN_TURNS;
      if (hardStop) state.hardStopIssued = true;
      return {
        taskId: task.id,
        agent,
        used: state.used,
        max: state.max,
        remaining,
        kind: "final",
        final: true,
        allowedTools: [...FINAL_STEP_ALLOWED_TOOLS],
        ...(hardStop ? { hardStop: true } : {}),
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

  /**
   * Mark early wrap-up requested (task record already updated).
   *
   * `finalPrompted` is set by the idle path, which starts the final prompt
   * itself. Recording that injection here prevents `turn_end` from queuing a
   * second copy of the same instruction after the run completes.
   */
  requestWrapUp(task: TaskRecord, options: { finalPrompted?: boolean } = {}): void {
    const state = this.ensure(task);
    // The next turn is final even when many turns nominally remain.
    state.max = Math.min(state.max, state.used + 1);
    if (options.finalPrompted) {
      state.finalInjectedForMax = state.max;
      state.finalInjectedAt = state.used;
      void this.ledger.markFinalNotice(task.id, state.used).catch(() => {});
    }
  }

  /**
   * True while the current budget generation is in its wrap-up/final phase.
   * Used to label a `blocked` reply caused by the host withdrawing tools as a
   * budget-induced pseudo-block rather than a real dead end.
   */
  isFinalPhase(taskId: string): boolean {
    const task = this.ledger.get(taskId);
    if (!task) return false;
    const state = this.ensure(task);
    return task.wrap_up_requested === true
      || state.finalInjectedForMax === state.max
      || state.used >= state.max;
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

/**
 * The one progress line the final instruction asks the expert to write before
 * the three-section handoff. Returns the model's own sentence, or undefined
 * when it did not write one (the host must never invent a summary).
 */
export function extractHandoffProgress(reply: string): string | undefined {
  const explicit = /(?:^|\n)\s*进展[:：]\s*(.+?)\s*(?:\n|$)/.exec(reply)?.[1]?.trim();
  if (explicit && explicit.length <= 280) return explicit;
  // A model can ignore the extra line. Fall back to the first sentence of its
  // own 已完成 section when that sentence already carries a concrete number;
  // never synthesize a summary from anything else.
  const done = /(?:^|\n)\s*已完成[:：]\s*([\s\S]*?)(?=\n\s*还差什么[:：]|$)/.exec(reply)?.[1]?.trim();
  const firstSentence = done?.split(/(?<=[。！？.!?])\s*/)[0]?.trim();
  if (firstSentence && firstSentence.length <= 280 && /\d/.test(firstSentence)) return firstSentence;
  return undefined;
}

/** Extract workspace-looking paths from a free-text reply (best effort). */
export function extractReplyArtifacts(reply: string, limit = 20): string[] {
  const paths = new Set<string>();
  // Any non-path character may precede the path, so CJK punctuation such as
  // “报告：docs/reports/x.md” is a valid boundary. Excluding path characters
  // keeps the match from starting inside a URL or another path.
  const re = /(?:^|[^A-Za-z0-9._\-/])((?:docs|scripts|results|assets|data|artifacts)\/[A-Za-z0-9._\-/]+)/g;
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
export function buildPartialReply(
  lastText: string | undefined,
  task: TaskRecord,
  budget?: { used: number; max: number },
): string {
  const text = (lastText ?? "").trim();
  const used = budget?.used ?? task.steps_used ?? 0;
  const max = budget?.max ?? task.max_steps;
  const overrun = max !== undefined && used > max ? used - max : 0;
  const hasSections = hasResultSections(text);
  if (hasSections) {
    // Keep the model's own handoff, but never hide a budget overrun from the
    // reader. The suffix is host metadata, not invented content.
    if (overrun > 0 && !text.includes("超出步数预算")) {
      return `${text}\n\n[预算收尾] 已用 ${used} / ${max} 步，超出 ${overrun} 步；模型在收尾后仍继续尝试不可用的工具，运行时已强制中止。`;
    }
    return text;
  }
  const done = text || "尚无可交付内容（预算结束前模型没有产出可交付文本）。";
  const stopReason = overrun > 0
    ? `任务 ${task.id} 超出步数预算（已用 ${used} / ${max} 步，超出 ${overrun} 步）。模型在收尾后仍继续尝试调用已不可用的工具，运行时已强制中止该次运行并交回停点前的最好结果，可能仍有未核验内容或未写出的文件。`
    : task.wrap_up_requested === true
      ? `任务 ${task.id} 按用户“先交付”请求在步数预算内收尾（已用 ${used} / ${max ?? "?"} 步），未调用 complete_task 声明 final。以上是停点前的最好结果，可能仍有未核验内容或未写出的文件。`
      : `任务 ${task.id} 在步数预算内没有完成最终交付（已用 ${used} / ${max ?? "?"} 步，未调用 complete_task 声明 final）。以上是停点前的最好结果，可能仍有未核验内容或未写出的文件。`;
  return [
    "已完成：",
    done,
    "",
    "还差什么：",
    stopReason,
    "",
    "建议下一步：",
    `请用户确认是否继续。续做会在同一专家、同一上下文上追加预算，保留已读材料与已写文件，不重复已完成的检索。`,
  ].join("\n");
}
