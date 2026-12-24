/** Durable flat task ledger and per-agent notification queue. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TaskOutcome } from "@brainpilot/protocol";

export type TaskStatus = "pending" | "replied" | "cancelled";

export interface TaskRecord {
  goal_id?: string;
  goal_revision?: number;
  review_scope?: "data" | "methods" | "sources";
  review_version?: string;
  id: string;
  seq: number;
  created_by: string;
  assigned_to: string;
  content: string;
  status: TaskStatus;
  reply?: string;
  created_at: number;
  completed_at?: number;
  max_steps?: number;
  steps_used?: number;
  wrap_up_requested?: boolean;
  partial?: boolean;
  /** Last partial handoff text, retained after a resume clears `reply`. */
  partial_reply?: string;
  outcome?: TaskOutcome;
  /**
   * A `blocked` reply produced while the step-budget wrap-up had withdrawn the
   * expert's tools. The block is a budget artifact, not an environment failure;
   * the task event tells the principal to present it as such.
   */
  pseudo_blocked?: boolean;
  artifacts?: string[];
  resume_count?: number;
  interrupted_at?: number;
  resumed_at?: number;
}

interface StoredTask extends TaskRecord {
  reminded_at?: number;
  unhandled_notified_at?: number;
  /** Last step at which the 2-steps-left notice was injected. */
  wrap_up_notice_step?: number;
  /** Last step at which the final (complete_task-only) instruction was injected. */
  final_step_notice_step?: number;
  /** High-water mark for progress check-ins already requested. */
  progress_requested_step?: number;
}

export type TaskNotificationKind =
  | "assigned"
  | "replied"
  | "cancelled"
  | "resumed"
  | "unhandled"
  | "system"
  | "trace";

export interface DispatchTaskOptions {
  goal?: { id: string; revision: number };
  maxSteps?: number;
}

export interface CompleteTaskOptions {
  outcome?: TaskOutcome;
  artifacts?: string[];
  /** Mark a blocked reply as caused by the budget wrap-up (set by the host). */
  pseudoBlocked?: boolean;
}

export interface ResumeTaskOptions {
  additionalSteps: number;
  instruction?: string;
}

export type ResumeTaskResult =
  | { resumed: true; task: TaskRecord }
  | { resumed: false; reason: "not_found" | "not_partial" | "still_pending" | "not_creator"; task?: TaskRecord };


export interface TaskNotification {
  id: string;
  seq: number;
  kind: TaskNotificationKind;
  to_agent: string;
  from_agent: string;
  task_id?: string;
  content: string;
  created_at: number;
}

interface StoredLedger {
  next_task_seq: number;
  next_notification_seq: number;
  tasks: StoredTask[];
  notifications: TaskNotification[];
  // Legacy readers see only their original business task and mailbox schema.
  task_goals?: Record<string, { goal_id: string; goal_revision: number }>;
  review_records?: StoredTask[];
  review_notices?: TaskNotification[];
  delivery_paused: boolean;
  paused_agents: string[];
}

export const MAX_PENDING_NOTIFICATIONS = 20;
export const TASK_BATCH_MAX_NOTIFICATIONS = 3;
export const TASK_CONTEXT_MAX_CHARS = 24_000;

export class TaskQueueFullError extends Error {
  constructor(readonly agent: string, readonly limit: number) {
    super(`task notification queue for "${agent}" is full (limit ${limit})`);
    this.name = "TaskQueueFullError";
  }
}

export class TaskLedgerCorruptError extends Error {
  constructor(readonly path: string, cause?: unknown) {
    super(`invalid task ledger: ${path}${cause instanceof Error ? ` (${cause.message})` : ""}`);
    this.name = "TaskLedgerCorruptError";
    this.cause = cause;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateStoredLedger(value: unknown): StoredLedger {
  if (!isRecord(value)) throw new Error("root must be an object");
  const nextTaskSeq = value.next_task_seq;
  const nextNotificationSeq = value.next_notification_seq;
  const records = value.review_records ?? [];
  const notices = value.review_notices ?? [];
  if (!Array.isArray(records) || !Array.isArray(notices)
      || records.some((task) => !isRecord(task) || !task.review_scope || typeof task.assigned_to !== "string"
        || !/^bp-review-[a-f0-9]{32}$/.test(task.assigned_to) || task.created_by !== "principal")
      || notices.some((item) => !isRecord(item) || item.kind !== "system" || item.to_agent !== "principal")) {
    throw new Error("invalid independent review records");
  }
  const tasks = Array.isArray(value.tasks) ? [...value.tasks, ...records] : undefined;
  const notifications = Array.isArray(value.notifications) ? [...value.notifications, ...notices] : undefined;
  if (!Number.isInteger(nextTaskSeq) || Number(nextTaskSeq) < 1) throw new Error("next_task_seq must be a positive integer");
  if (!Number.isInteger(nextNotificationSeq) || Number(nextNotificationSeq) < 1) throw new Error("next_notification_seq must be a positive integer");
  if (!Array.isArray(tasks) || !Array.isArray(notifications)) throw new Error("tasks and notifications must be arrays");

  const taskIds = new Set<string>();
  const normalizedTasks: StoredTask[] = [];
  let maxTaskSeq = 0;
  for (const task of tasks) {
    if (!isRecord(task) || typeof task.id !== "string" || !Number.isInteger(task.seq) || Number(task.seq) < 1) throw new Error("invalid task record");
    if (taskIds.has(task.id)) throw new Error(`duplicate task id: ${task.id}`);
    if (typeof task.created_by !== "string" || typeof task.assigned_to !== "string" || typeof task.content !== "string") throw new Error(`invalid task fields: ${task.id}`);
    const status = task.status === "completed" ? "replied" : task.status;
    if (status !== "pending" && status !== "replied" && status !== "cancelled") throw new Error(`invalid task status: ${task.id}`);
    if (typeof task.created_at !== "number") throw new Error(`invalid task timestamp: ${task.id}`);
    taskIds.add(task.id);
    const binding = isRecord(value.task_goals) ? value.task_goals[task.id] : undefined;
    const goal = isRecord(binding) && typeof binding.goal_id === "string" && Number.isSafeInteger(binding.goal_revision)
      ? { goal_id: binding.goal_id, goal_revision: Number(binding.goal_revision) } : {};
    normalizedTasks.push({ ...task, ...goal, status } as StoredTask);
    maxTaskSeq = Math.max(maxTaskSeq, Number(task.seq));
  }

  const notificationIds = new Set<string>();
  const normalizedNotifications: TaskNotification[] = [];
  let maxNotificationSeq = 0;
  const kinds = new Set<TaskNotificationKind>(["assigned", "replied", "cancelled", "resumed", "unhandled", "system", "trace"]);
  for (const notification of notifications) {
    if (!isRecord(notification) || typeof notification.id !== "string" || !Number.isInteger(notification.seq) || Number(notification.seq) < 1) throw new Error("invalid notification record");
    if (notificationIds.has(notification.id)) throw new Error(`duplicate notification id: ${notification.id}`);
    const kind = notification.kind === "completed" ? "replied" : notification.kind;
    if (!kinds.has(kind as TaskNotificationKind)) throw new Error(`invalid notification kind: ${notification.id}`);
    if (typeof notification.to_agent !== "string" || typeof notification.from_agent !== "string" || typeof notification.content !== "string" || typeof notification.created_at !== "number") throw new Error(`invalid notification fields: ${notification.id}`);
    if (notification.task_id !== undefined && (!taskIds.has(String(notification.task_id)))) throw new Error(`notification references missing task: ${notification.id}`);
    notificationIds.add(notification.id);
    normalizedNotifications.push({ ...notification, kind } as TaskNotification);
    maxNotificationSeq = Math.max(maxNotificationSeq, Number(notification.seq));
  }
  if (Number(nextTaskSeq) <= maxTaskSeq) throw new Error("next_task_seq does not exceed existing tasks");
  if (Number(nextNotificationSeq) <= maxNotificationSeq) throw new Error("next_notification_seq does not exceed existing notifications");
  const pausedAgents = value.paused_agents ?? [];
  if (!Array.isArray(pausedAgents) || pausedAgents.some((agent) => typeof agent !== "string")) throw new Error("paused_agents must be a string array");
  if (value.delivery_paused !== undefined && typeof value.delivery_paused !== "boolean") throw new Error("delivery_paused must be boolean");
  return {
    next_task_seq: Number(nextTaskSeq),
    next_notification_seq: Number(nextNotificationSeq),
    tasks: normalizedTasks.sort((a, b) => a.seq - b.seq),
    notifications: normalizedNotifications.sort((a, b) => a.seq - b.seq),
    delivery_paused: value.delivery_paused === true,
    paused_agents: [...new Set(pausedAgents)],
  };
}

export class TaskLedger {
  private nextTaskSeq = 1;
  private nextNotificationSeq = 1;
  private tasks: StoredTask[] = [];
  private notifications: TaskNotification[] = [];
  private deliveryPaused = false;
  private pausedAgents = new Set<string>();
  private operations: Promise<void> = Promise.resolve();

  constructor(readonly sessionId: string, private readonly persistPath?: string) {}

  private publicTask(task: StoredTask): TaskRecord {
    const {
      reminded_at: _r,
      unhandled_notified_at: _u,
      wrap_up_notice_step: _w,
      final_step_notice_step: _f,
      progress_requested_step: _p,
      ...record
    } = task;
    return { ...record };
  }

  private taskId(seq: number): string {
    return `task_${String(seq).padStart(6, "0")}`;
  }

  private notificationId(seq: number): string {
    return `task_event_${String(seq).padStart(6, "0")}`;
  }

  private enqueue(
    kind: TaskNotificationKind,
    toAgent: string,
    fromAgent: string,
    content: string,
    taskId?: string,
  ): TaskNotification {
    // Backpressure applies to new work (and trace work), never to terminal
    // replies/cancellations/errors that unblock an existing creator.
    if ((kind === "assigned" || kind === "trace") && this.count(toAgent) >= MAX_PENDING_NOTIFICATIONS) {
      throw new TaskQueueFullError(toAgent, MAX_PENDING_NOTIFICATIONS);
    }
    const seq = this.nextNotificationSeq++;
    const notification: TaskNotification = {
      id: this.notificationId(seq),
      seq,
      kind,
      to_agent: toAgent,
      from_agent: fromAgent,
      ...(taskId ? { task_id: taskId } : {}),
      content,
      created_at: Date.now(),
    };
    this.notifications.push(notification);
    return notification;
  }

  private async mutate<T>(fn: () => T, shouldPersist?: (value: T) => boolean): Promise<T> {
    let result!: T;
    let failure: unknown;
    this.operations = this.operations.then(async () => {
      const before = {
        nextTaskSeq: this.nextTaskSeq,
        nextNotificationSeq: this.nextNotificationSeq,
        tasks: structuredClone(this.tasks),
        notifications: structuredClone(this.notifications),
        deliveryPaused: this.deliveryPaused,
        pausedAgents: new Set(this.pausedAgents),
      };
      try {
        result = fn();
        if (!shouldPersist || shouldPersist(result)) await this.persist();
      } catch (err) {
        this.nextTaskSeq = before.nextTaskSeq;
        this.nextNotificationSeq = before.nextNotificationSeq;
        this.tasks = before.tasks;
        this.notifications = before.notifications;
        this.deliveryPaused = before.deliveryPaused;
        this.pausedAgents = before.pausedAgents;
        failure = err;
      }
    });
    await this.operations;
    if (failure) throw failure;
    return result;
  }

  async dispatch(
    createdBy: string,
    assignedTo: string,
    content: string,
    options: DispatchTaskOptions = {},
  ): Promise<TaskRecord> {
    return this.mutate(() => {
      if (options.goal) {
        // Serialize the check with creation. Distinct scopes can still run in
        // parallel, even under the same owner.
        const existing = this.tasks.find((task) => task.status === "pending"
          && task.created_by === createdBy && task.assigned_to === assignedTo
          && task.goal_id === options.goal!.id && task.goal_revision === options.goal!.revision
          && task.content.trim().replace(/\s+/g, " ") === content.trim().replace(/\s+/g, " "));
        if (existing) throw new Error(`Task ${existing.id} is already assigned. Wait for the result; do not dispatch it again.`);
      }
      const seq = this.nextTaskSeq++;
      const task: StoredTask = {
        ...(options.goal ? { goal_id: options.goal.id, goal_revision: options.goal.revision } : {}),
        id: this.taskId(seq),
        seq,
        created_by: createdBy,
        assigned_to: assignedTo,
        content,
        status: "pending",
        created_at: Date.now(),
        ...(options.maxSteps !== undefined ? { max_steps: options.maxSteps, steps_used: 0 } : {}),
      };
      // Queue capacity is checked before the task becomes visible.
      this.enqueue("assigned", assignedTo, createdBy, content, task.id);
      this.tasks.push(task);
      return this.publicTask(task);
    });
  }

  /** Create the entire coverage plan or none of it. Only the host launches
   * these one-shot sessions; never route them via a named agent's mailbox. */
  async dispatchReview(
    goal: { id: string; revision: number }, version: string, text: string,
    assignments: { scope: NonNullable<TaskRecord["review_scope"]>; reviewer: string }[],
  ): Promise<TaskRecord[]> {
    return this.mutate(() => assignments.map(({ scope, reviewer }) => {
      const seq = this.nextTaskSeq++;
      const task: StoredTask = {
        id: this.taskId(seq), seq, created_by: "principal", assigned_to: reviewer,
        goal_id: goal.id, goal_revision: goal.revision, review_scope: scope, review_version: version,
        content: text, status: "pending", created_at: Date.now(),
      };
      this.tasks.push(task);
      return this.publicTask(task);
    }));
  }

  async complete(
    taskId: string,
    assignee: string,
    reply: string,
    options: CompleteTaskOptions = {},
  ): Promise<TaskRecord> {
    return this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task) throw new Error(`task not found: ${taskId}`);
      if (task.assigned_to !== assignee) throw new Error(`task ${taskId} is assigned to ${task.assigned_to}`);
      const outcome = options.outcome ?? "final";
      if (task.status === "replied") {
        if (task.reply === reply && (task.outcome ?? "final") === outcome) return this.publicTask(task);
        throw new Error(`task ${taskId} already has a different reply`);
      }
      if (task.status !== "pending") throw new Error(`task ${taskId} is ${task.status}`);
      if (!task.review_scope) this.enqueue("replied", task.created_by, assignee, reply, task.id);
      task.status = "replied";
      task.reply = reply;
      task.completed_at = Date.now();
      task.outcome = outcome;
      task.partial = outcome === "partial";
      // Keep the handoff text for both partial and blocked replies: a resume
      // clears `reply`, and the UI still needs the original card collapsed to
      // one expandable line.
      if (outcome === "partial" || outcome === "blocked") task.partial_reply = reply;
      if (outcome === "blocked" && options.pseudoBlocked === true) task.pseudo_blocked = true;
      else delete task.pseudo_blocked;
      if (options.artifacts && options.artifacts.length > 0) task.artifacts = [...options.artifacts];
      task.wrap_up_requested = false;
      // A completed task must never look interrupted or half-notified.
      delete task.interrupted_at;
      delete task.reminded_at;
      delete task.unhandled_notified_at;
      this.notifications = this.notifications.filter(
        (notification) => !(notification.kind === "assigned" && notification.task_id === task.id),
      );
      return this.publicTask(task);
    });
  }

  /** Persist the task-level model-turn counter (best effort; UI/history only). */
  async recordSteps(taskId: string, stepsUsed: number): Promise<TaskRecord | undefined> {
    let result: TaskRecord | undefined;
    await this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task) return;
      const observed = Math.max(0, Math.trunc(stepsUsed));
      // Never clamp to `max_steps`: a wrap-up can narrow the budget mid-run and
      // the model may still produce over-budget turns. Hiding that as "1 / 1"
      // was exactly what made the incident look like a normal wrap-up.
      task.steps_used = Math.max(task.steps_used ?? 0, observed);
      result = this.publicTask(task);
    });
    return result;
  }

  /** Record which progress check-in step was requested for a task. */
  async markProgressRequested(taskId: string, step: number): Promise<void> {
    await this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.status !== "pending") return;
      task.progress_requested_step = Math.max(task.progress_requested_step ?? 0, step);
    });
  }

  /** Mark that the 2-steps-left notice was injected at `step`. */
  async markWrapUpNotice(taskId: string, step: number): Promise<void> {
    await this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.status !== "pending") return;
      task.wrap_up_notice_step = Math.max(task.wrap_up_notice_step ?? 0, step);
    });
  }

  /** Mark that the final complete_task-only instruction was injected at `step`. */
  async markFinalNotice(taskId: string, step: number): Promise<void> {
    await this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.status !== "pending") return;
      task.final_step_notice_step = Math.max(task.final_step_notice_step ?? 0, step);
    });
  }

  /**
   * Ask for early delivery. The next model turn becomes the final step: the
   * host restricts tools to `complete_task` and injects the three-section
   * handoff instruction. It does not abort the current turn.
   */
  async requestWrapUp(taskId: string): Promise<TaskRecord> {
    const claim = await this.claimWrapUp(taskId);
    if (!claim.accepted) throw new Error(`cannot wrap task ${taskId}: ${claim.reason}`);
    return claim.task;
  }

  /** Serialize the generation check and first request with completion and resume. */
  async claimWrapUp(taskId: string, expectedResumeCount?: number): Promise<
    | { accepted: true; first: boolean; task: TaskRecord }
    | { accepted: false; reason: "no_pending_task" | "already_completed" | "not_running" }
  > {
    return this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.review_scope) return { accepted: false, reason: "no_pending_task" } as const;
      if (task.status !== "pending") return { accepted: false, reason: "already_completed" } as const;
      if ((expectedResumeCount !== undefined && (task.resume_count ?? 0) !== expectedResumeCount)
        || task.interrupted_at !== undefined || this.isPaused(task.assigned_to)
        || this.pendingAssignedTo(task.assigned_to)[0]?.id !== task.id) {
        return { accepted: false, reason: "not_running" } as const;
      }
      if (task.wrap_up_requested) {
        return { accepted: true, first: false, task: this.publicTask(task) } as const;
      }
      task.wrap_up_requested = true;
      // Effectively "one step left": the budget bar must agree with what the
      // expert is about to do, and a later resume appends from this point.
      if (task.max_steps !== undefined) {
        task.max_steps = Math.max(1, (task.steps_used ?? 0) + 1);
      }
      // Keep the final-turn injection unclaimed so the next turn is the wrap-up
      // step even if this request landed mid-run.
      delete task.final_step_notice_step;
      return { accepted: true, first: true, task: this.publicTask(task) } as const;
    }, (result) => result.accepted && result.first);
  }

  /**
   * Continue a partial (or interrupted) task in place with the SAME expert and
   * an appended budget. The original content/history stay intact; only the
   * terminal reply fields are cleared so a new handoff can land.
   */
  async resume(taskId: string, requester: string, options: ResumeTaskOptions): Promise<ResumeTaskResult> {
    let outcome: ResumeTaskResult = { resumed: false, reason: "not_found" };
    await this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.review_scope) {
        outcome = { resumed: false, reason: "not_found" };
        return;
      }
      if (task.created_by !== requester) {
        outcome = { resumed: false, reason: "not_creator", task: this.publicTask(task) };
        return;
      }
      if (task.status === "cancelled") {
        outcome = { resumed: false, reason: "not_partial", task: this.publicTask(task) };
        return;
      }
      if (task.status === "pending" && !task.interrupted_at) {
        outcome = { resumed: false, reason: "still_pending", task: this.publicTask(task) };
        return;
      }
      const previousBudget = task.max_steps ?? task.steps_used ?? 0;
      const base = Math.max(task.steps_used ?? 0, previousBudget);
      task.max_steps = base + Math.max(1, Math.trunc(options.additionalSteps));
      task.status = "pending";
      delete task.reply;
      delete task.completed_at;
      delete task.partial;
      delete task.outcome;
      delete task.pseudo_blocked;
      delete task.wrap_up_requested;
      delete task.interrupted_at;
      delete task.reminded_at;
      delete task.unhandled_notified_at;
      delete task.wrap_up_notice_step;
      delete task.final_step_notice_step;
      delete task.progress_requested_step;
      task.resume_count = (task.resume_count ?? 0) + 1;
      task.resumed_at = Date.now();
      const instruction = options.instruction
        ? `\nInstruction from ${requester}: ${options.instruction}`
        : "";
      this.enqueue(
        "resumed",
        task.assigned_to,
        requester,
        `Task ${task.id} resumed in place. Continue from your existing context and already-produced results; do not repeat completed searches or rewrite finished artifacts. ` +
          `Additional budget: ${Math.trunc(options.additionalSteps)} steps (total ${task.max_steps}).${instruction}\n` +
          `Original task contract:\n${task.content}`,
        task.id,
      );
      outcome = { resumed: true, task: this.publicTask(task) };
    });
    return outcome;
  }

  /** Mark pending tasks assigned to these agents as interrupted by the user. */
  async markInterrupted(agents: readonly string[]): Promise<void> {
    const set = new Set(agents);
    await this.mutate(() => {
      const now = Date.now();
      for (const task of this.tasks) {
        if (task.status === "pending" && set.has(task.assigned_to)) task.interrupted_at = now;
      }
    });
  }

  async cancel(taskId: string, requester: string, reason: string): Promise<TaskRecord> {
    return this.mutate(() => {
      const task = this.tasks.find((candidate) => candidate.id === taskId);
      if (!task || task.review_scope) throw new Error(`task not found: ${taskId}`);
      if (task.created_by !== requester) throw new Error(`task ${taskId} was created by ${task.created_by}`);
      if (task.status === "cancelled") return this.publicTask(task);
      if (task.status !== "pending") throw new Error(`task ${taskId} is ${task.status}`);
      task.status = "cancelled";
      task.reply = reason;
      task.completed_at = Date.now();
      this.notifications = this.notifications.filter(
        (notification) => !(notification.kind === "assigned" && notification.task_id === task.id),
      );
      if (!task.review_scope) this.enqueue("cancelled", task.assigned_to, requester, reason, task.id);
      return this.publicTask(task);
    });
  }

  async cancelAssignedTo(agent: string, reason: string): Promise<TaskRecord[]> {
    return this.mutate(() => {
      const cancelled: TaskRecord[] = [];
      for (const task of this.tasks) {
        if (task.review_scope || task.assigned_to !== agent || task.status !== "pending") continue;
        this.enqueue("cancelled", task.created_by, "system", reason, task.id);
        task.status = "cancelled";
        task.reply = reason;
        task.completed_at = Date.now();
        this.notifications = this.notifications.filter(
          (notification) => !(notification.kind === "assigned" && notification.task_id === task.id),
        );
        cancelled.push(this.publicTask(task));
      }
      return cancelled;
    });
  }

  /** Destructively clear work that must not survive a workspace rollback. */
  async cancelAllPending(reason: string): Promise<TaskRecord[]> {
    return this.mutate(() => {
      const cancelled: TaskRecord[] = [];
      for (const task of this.tasks) {
        if (task.status !== "pending") continue;
        task.status = "cancelled";
        task.reply = reason;
        task.completed_at = Date.now();
        cancelled.push(this.publicTask(task));
      }
      // Terminal and system notifications can also carry assumptions about
      // the pre-rollback workspace, so the entire delivery queue is discarded.
      this.notifications = [];
      return cancelled;
    });
  }

  async enqueueTrace(fromAgent: string, content: string): Promise<TaskNotification> {
    return this.mutate(() => this.enqueue("trace", "trace", fromAgent, content));
  }

  async enqueueSystem(toAgent: string, content: string, taskId?: string): Promise<void> {
    await this.mutate(() => { this.enqueue("system", toAgent, "system", content, taskId); });
  }

  /** Claim the one allowed reminder for every pending assignment of an agent. */
  async claimReminder(agent: string): Promise<boolean> {
    return this.mutate(() => {
      const now = Date.now();
      const claimable = this.tasks.filter(
        (task) => !task.review_scope && task.assigned_to === agent && task.status === "pending" && !task.reminded_at,
      );
      for (const task of claimable) task.reminded_at = now;
      return claimable.length > 0;
    });
  }

  async notifyUnhandled(agent: string): Promise<string[]> {
    return this.mutate(() => {
      const now = Date.now();
      const notified: string[] = [];
      for (const task of this.tasks) {
        if (
          task.assigned_to !== agent || task.status !== "pending" ||
          task.review_scope || !task.reminded_at || task.unhandled_notified_at
        ) continue;
        this.enqueue(
          "unhandled",
          task.created_by,
          "system",
          `Agent "${agent}" did not act on task ${task.id} after one reminder.`,
          task.id,
        );
        task.unhandled_notified_at = now;
        notified.push(task.id);
      }
      return notified;
    });
  }

  pendingAssignedTo(agent: string): TaskRecord[] {
    return this.tasks
      .filter((task) => !task.review_scope && task.assigned_to === agent && task.status === "pending")
      .sort((a, b) => a.seq - b.seq)
      .map((task) => this.publicTask(task));
  }

  pendingCreatedBy(agent: string): TaskRecord[] {
    return this.tasks
      .filter((task) => !task.review_scope && task.created_by === agent && task.status === "pending")
      .sort((a, b) => a.seq - b.seq)
      .map((task) => this.publicTask(task));
  }

  list(): TaskRecord[] {
    const rank: Record<TaskStatus, number> = { pending: 0, replied: 1, cancelled: 2 };
    return [...this.tasks]
      .sort((a, b) => rank[a.status] - rank[b.status] || a.seq - b.seq)
      .map((task) => this.publicTask(task));
  }

  get(taskId: string): TaskRecord | undefined {
    const task = this.tasks.find((candidate) => candidate.id === taskId);
    return task ? this.publicTask(task) : undefined;
  }

  peekBatch(
    agent: string,
    maxNotifications = TASK_BATCH_MAX_NOTIFICATIONS,
    maxChars = TASK_CONTEXT_MAX_CHARS,
  ): TaskNotification[] {
    const out: TaskNotification[] = [];
    let chars = 0;
    for (const notification of this.notifications) {
      if (notification.to_agent !== agent) continue;
      if (out.length >= maxNotifications) break;
      const next = chars + notification.content.length;
      if (out.length > 0 && next > maxChars) break;
      out.push({ ...notification });
      chars = next;
    }
    return out;
  }

  async acknowledge(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    await this.mutate(() => {
      this.notifications = this.notifications.filter((notification) => !idSet.has(notification.id));
    });
  }

  /** Atomically acknowledge a delivered batch only while its target is active. */
  async acknowledgeIfActive(agent: string, ids: readonly string[]): Promise<boolean> {
    if (ids.length === 0) return true;
    const idSet = new Set(ids);
    return this.mutate(() => {
      if (this.isPaused(agent)) return false;
      this.notifications = this.notifications.filter((notification) => !idSet.has(notification.id));
      return true;
    });
  }

  count(agent: string): number {
    return this.notifications.reduce((total, notification) => total + Number(notification.to_agent === agent), 0);
  }

  hasNotification(id: string): boolean {
    return this.notifications.some((notification) => notification.id === id);
  }

  notificationTargets(): string[] {
    return [...new Set(this.notifications.map((notification) => notification.to_agent))];
  }

  hasPausedDelivery(): boolean {
    return this.deliveryPaused || this.pausedAgents.size > 0;
  }

  isDeliveryPausedGlobally(): boolean {
    return this.deliveryPaused;
  }

  isPaused(agent: string): boolean {
    return this.deliveryPaused || this.pausedAgents.has(agent);
  }

  async pauseAgent(agent: string): Promise<void> {
    if (this.pausedAgents.has(agent)) return;
    await this.mutate(() => { this.pausedAgents.add(agent); });
  }

  async pauseDelivery(): Promise<void> {
    if (this.deliveryPaused) return;
    await this.mutate(() => { this.deliveryPaused = true; });
  }

  async resumeDelivery(): Promise<void> {
    if (!this.hasPausedDelivery()) return;
    await this.mutate(() => {
      this.deliveryPaused = false;
      this.pausedAgents.clear();
    });
  }

  async recover(): Promise<void> {
    if (!this.persistPath) return;
    try {
      const parsed = validateStoredLedger(JSON.parse(await readFile(this.persistPath, "utf8")));
      this.nextTaskSeq = parsed.next_task_seq;
      this.nextNotificationSeq = parsed.next_notification_seq;
      this.tasks = parsed.tasks;
      this.notifications = parsed.notifications;
      this.deliveryPaused = parsed.delivery_paused;
      this.pausedAgents = new Set(parsed.paused_agents);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new TaskLedgerCorruptError(this.persistPath, err);
    }
  }

  async flush(): Promise<void> {
    await this.operations;
  }

  private async persist(): Promise<void> {
    if (!this.persistPath) return;
    await mkdir(dirname(this.persistPath), { recursive: true });
    const reviews = this.tasks.filter((task) => task.review_scope);
    const ids = new Set(reviews.map((task) => task.id));
    const privateNotice = (item: TaskNotification) => !!item.task_id && ids.has(item.task_id);
    const goals: NonNullable<StoredLedger["task_goals"]> = {};
    const business = this.tasks.filter((task) => !task.review_scope).map((task) => {
      const { goal_id, goal_revision, ...original } = task;
      if (goal_id && goal_revision) goals[task.id] = { goal_id, goal_revision };
      return original;
    });
    const snapshot: StoredLedger = {
      next_task_seq: this.nextTaskSeq,
      next_notification_seq: this.nextNotificationSeq,
      tasks: business,
      notifications: this.notifications.filter((item) => !privateNotice(item)),
      ...(Object.keys(goals).length ? { task_goals: goals } : {}),
      ...(reviews.length ? { review_records: reviews, review_notices: this.notifications.filter(privateNotice) } : {}),
      delivery_paused: this.deliveryPaused,
      paused_agents: [...this.pausedAgents],
    };
    const tmp = `${this.persistPath}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(snapshot, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(tmp, this.persistPath);
  }
}
