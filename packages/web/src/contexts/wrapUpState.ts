import type { TaskRecord } from "@brainpilot/protocol";
import type { AgentStatus } from "../contracts/backend";

/**
 * Orchestrator / bookkeeping agents never deliver expert work, so a wrap-up
 * request must never target them — in particular there is no "principal"
 * fallback when no specialist task is pending.
 */
const NON_DELIVERABLE_AGENTS = new Set(["principal", "host", "trace"]);

function isNonDeliverableAgent(name: string): boolean {
  return NON_DELIVERABLE_AGENTS.has(name.trim().toLowerCase());
}

/**
 * The single expert task the "先交付" (deliver-now) action is bound to. The
 * click carries the exact task / assignee / generation observed at render
 * time so a stale click can never be applied to a newer task.
 */
export interface WrapUpTarget {
  /** Task id from the ledger. */
  id: string;
  /** Assignee expert name. */
  name: string;
  /** Task generation pin (`resume_count`); 0 when the runtime didn't send one. */
  resumeCount: number;
}

/** Stable per-session bookkeeping key for one task generation. */
export function wrapUpAcceptedKey(sessionId: string, taskId: string): string {
  return `${sessionId}:${taskId}`;
}

/**
 * One transient "先交付" outcome for a session. Feedback outlives neither the
 * generation it spoke about nor the session it was raised in, so each notice
 * carries the target it describes and a token that lets a scheduled clear run
 * without erasing a notice that replaced it in the meantime.
 */
export interface WrapUpNotice {
  /** Monotonic id; a late timer only clears the notice it was scheduled for. */
  token: number;
  message: string;
  /**
   * Target the outcome describes, or null for situational feedback that is
   * already about a stale target (its withdrawal is the timer, not the ledger).
   */
  target: WrapUpTarget | null;
}

/**
 * True while `target` is still exactly the pending task generation it names.
 * Read AFTER an await: a reply that outlived its generation (task completed,
 * resumed into a newer generation, or reassigned) must stay silent, so it can
 * never paint feedback onto a finished task or a newer generation.
 */
export function isWrapUpTargetCurrent(
  tasks: readonly TaskRecord[],
  target: WrapUpTarget,
): boolean {
  const task = tasks.find((item) => item.id === target.id);
  if (!task || task.status !== "pending") return false;
  return assignedName(task) === target.name && taskGeneration(task) === target.resumeCount;
}

/**
 * A task is still interrupted only while the interrupt stamp has not been
 * superseded by a resume. `interrupted_at` is a numeric epoch (`number`, not an
 * ISO string) and is retained as history after `resume` flips the task back to
 * pending, so the pair — not the stamp alone — decides.
 */
export function isCurrentlyInterrupted(task: TaskRecord): boolean {
  const interruptedAt = task.interrupted_at;
  if (typeof interruptedAt !== "number" || !Number.isFinite(interruptedAt) || interruptedAt <= 0) {
    return false;
  }
  const resumedAt = task.resumed_at;
  if (typeof resumedAt === "number" && Number.isFinite(resumedAt) && resumedAt >= interruptedAt) {
    return false; // resumed afterwards: a fresh pending generation
  }
  return true;
}

/** True when a ledger task can still accept a wrap-up request. */
function isDeliverableTask(task: TaskRecord): boolean {
  if (task.status !== "pending") return false; // replied / cancelled are done
  if (task.wrap_up_requested === true) return false; // already asked
  if (isCurrentlyInterrupted(task)) return false;
  const name = typeof task.assigned_to === "string" ? task.assigned_to.trim() : "";
  return name.length > 0 && !isNonDeliverableAgent(name);
}

function assignedName(task: TaskRecord): string {
  return typeof task.assigned_to === "string" ? task.assigned_to.trim() : "";
}

function taskGeneration(task: TaskRecord): number {
  return typeof task.resume_count === "number" && Number.isFinite(task.resume_count)
    ? task.resume_count
    : 0;
}

function toTarget(task: TaskRecord): WrapUpTarget {
  return {
    id: task.id,
    name: assignedName(task),
    resumeCount: taskGeneration(task),
  };
}

/**
 * Bind an explicit task id (targeted affordance) to a wrap-up target, applying
 * the same deliverability rules as the derived path. Returns null when the
 * task is gone, no longer pending, already asked, interrupted, or assigned to
 * a non-deliverable agent — the caller shows a situational notice instead of
 * sending a doomed request.
 */
export function bindWrapUpTask(
  tasks: readonly TaskRecord[],
  taskId: string,
): WrapUpTarget | null {
  const task = tasks.find((item) => item.id === taskId);
  if (!task || !isDeliverableTask(task)) return null;
  return toTarget(task);
}

export interface SelectWrapUpTargetOptions {
  /** Active session id; null for drafts / no selection. */
  sessionId: string | null;
  /** SSE connection for THIS session is open. */
  isConnected: boolean;
  /** A history refresh for this session is in flight — snapshot not yet trusted. */
  isRefreshing: boolean;
  /** Flat task ledger of the active session. */
  tasks: readonly TaskRecord[];
  /** Live agent states of the active session (running preference). */
  agents: readonly AgentStatus[];
  /**
   * Settled generations, keyed `wrapUpAcceptedKey(sessionId, taskId)` →
   * resume_count: one that was accepted OR one the runtime definitively closed
   * (already_completed / no_pending_task / not_running). Either way this
   * generation must not be offered (or submitted) again while the SSE snapshot
   * still lags behind; a newer generation has a different resume_count and is
   * offered normally.
   */
  accepted: Readonly<Record<string, number>>;
}

/**
 * Derive the ONE wrap-up target for the session's deliver-now action, or null
 * when there is nothing safe to offer. A target exists only while the session
 * is connected, its task snapshot is trustworthy (not mid-refresh), and a
 * truly pending expert task exists.
 *
 * Selection mirrors the runtime: per expert, the EARLIEST pending task is the
 * only candidate. If that earliest task was already asked, interrupted, or
 * already accepted, the expert is out — its later queued tasks are never
 * promoted past it. Across experts, an actively-running expert wins; ties go
 * to the oldest task (min seq), so exactly one explicit target is shown.
 */
export function selectWrapUpTarget(opts: SelectWrapUpTargetOptions): WrapUpTarget | null {
  const { sessionId, isConnected, isRefreshing, tasks, agents, accepted } = opts;
  if (!sessionId || !isConnected || isRefreshing) return null;

  const runningExperts = new Set(
    agents
      .filter((agent) => agent.status === "running" && !isNonDeliverableAgent(agent.name))
      .map((agent) => agent.name.trim()),
  );

  // Step 1 — per expert, the oldest pending task, before any eligibility
  // filter. Skipping an ineligible first item would target a queued successor
  // the runtime will not honour.
  const earliestPending = new Map<string, TaskRecord>();
  for (const task of tasks) {
    if (task.status !== "pending") continue;
    const name = assignedName(task);
    if (!name) continue;
    const existing = earliestPending.get(name);
    if (!existing || task.seq < existing.seq) earliestPending.set(name, task);
  }

  // Step 2 — drop experts whose earliest task cannot take a request now.
  const candidates: TaskRecord[] = [];
  for (const task of earliestPending.values()) {
    if (!isDeliverableTask(task)) continue;
    const key = wrapUpAcceptedKey(sessionId, task.id);
    if (accepted[key] === taskGeneration(task)) continue; // snapshot may lag
    candidates.push(task);
  }
  if (candidates.length === 0) return null;

  const active = candidates.filter((task) => runningExperts.has(assignedName(task)));
  const pool = active.length > 0 ? active : candidates;
  pool.sort((a, b) => a.seq - b.seq);
  return toTarget(pool[0]!);
}
