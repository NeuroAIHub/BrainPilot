import type { TaskRecord } from "@brainpilot/protocol";
import type { RenderItem } from "../../contexts/messageGroups";

/**
 * Decide which expert-activity group owns a task's single result card.
 *
 * The task ledger is conversation-wide, while the chat stream can split one
 * expert run into several groups when principal messages or tool calls land
 * between the expert's steps. Rendering `taskForAgent` in every group therefore
 * produced two to four copies of the same card (rc.4 S2b/S3/S4). A card belongs
 * to exactly one group: the latest one whose expert activity is at or before
 * the task's handback / latest status change.
 */
export interface TaskResultGroup {
  id: string;
  /** First and last activity timestamp for each agent in this group. */
  first: Map<string, number>;
  last: Map<string, number>;
  /** Task ids named by a complete_task tool call in this group. */
  completed: Set<string>;
}

interface TimedMessage {
  agent?: string;
  createdAt?: string;
  completedAt?: string;
  kind?: string;
  toolName?: string;
  toolInput?: unknown;
}

/** complete_task's args are a JSON string while streaming, an object after. */
function completedTaskId(message: TimedMessage): string | undefined {
  if (message.kind !== "tool" || message.toolName !== "complete_task") return undefined;
  let input = message.toolInput;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      return undefined;
    }
  }
  if (!input || typeof input !== "object") return undefined;
  const id = (input as { task_id?: unknown }).task_id;
  return typeof id === "string" && id ? id : undefined;
}

function messageTime(message: TimedMessage): number {
  const raw = message.completedAt ?? message.createdAt;
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function collectMessages(items: readonly RenderItem[], out: TimedMessage[]): void {
  for (const item of items) {
    if (item.type === "single") {
      out.push(item.message);
    } else if (item.type === "activity") {
      out.push(...item.steps);
    } else {
      collectMessages(item.items, out);
    }
  }
}

/** Summarize every expert group's activity window, in document order. */
export function taskResultGroups(items: readonly RenderItem[]): TaskResultGroup[] {
  const groups: TaskResultGroup[] = [];
  for (const item of items) {
    if (item.type !== "expertGroup") continue;
    const first = new Map<string, number>();
    const last = new Map<string, number>();
    const completed = new Set<string>();
    const messages: TimedMessage[] = [];
    collectMessages(item.items, messages);
    for (const message of messages) {
      const agent = message.agent;
      if (!agent) continue;
      const time = messageTime(message);
      if (!first.has(agent) || time < first.get(agent)!) first.set(agent, time);
      if (!last.has(agent) || time > last.get(agent)!) last.set(agent, time);
    }
    for (const message of messages) {
      const taskId = completedTaskId(message);
      if (taskId) completed.add(taskId);
    }
    groups.push({ id: item.id, first, last, completed });
  }
  return groups;
}

function handoffTime(task: TaskRecord): number {
  return task.completed_at ?? task.resumed_at ?? task.created_at ?? 0;
}

/** The one group that should render each task's card. */
export function placeTaskResultCards(
  items: readonly RenderItem[],
  tasks: readonly TaskRecord[],
): Map<string, TaskRecord[]> {
  const groups = taskResultGroups(items);
  const placed = new Map<string, TaskRecord[]>();
  if (groups.length === 0) return placed;

  for (const task of tasks) {
    const agent = task.assigned_to;
    const candidates = groups.filter((group) => group.last.has(agent));
    if (candidates.length === 0) continue;
    const at = handoffTime(task);

    // Exact link first: the complete_task call names the task id, so even a
    // tool-end timestamp a few milliseconds after task.completed_at cannot
    // push the card into the previous segment.
    const named = groups.filter((group) => group.completed.has(task.id));
    if (named.length > 0) {
      const bucket = placed.get(named[named.length - 1]!.id) ?? [];
      bucket.push(task);
      placed.set(named[named.length - 1]!.id, bucket);
      continue;
    }

    // Fallback texts (no complete_task) use the activity window. A small clock
    // tolerance covers a final text/tool event emitted just after the ledger
    // stamp without jumping to a genuinely later segment.
    const before = candidates.filter((group) => (group.last.get(agent) ?? 0) <= at + 2_000);
    let owner = before.reduce<TaskResultGroup | undefined>(
      (best, group) =>
        !best || (group.last.get(agent) ?? 0) >= (best.last.get(agent) ?? 0) ? group : best,
      undefined,
    );
    if (!owner) {
      // Clock skew / missing completed_at: use the first group at/after the
      // handback, else the last group for the agent rather than dropping the
      // card from the conversation entirely.
      const after = candidates
        .filter((group) => (group.first.get(agent) ?? 0) >= at)
        .sort((a, b) => (a.first.get(agent) ?? 0) - (b.first.get(agent) ?? 0));
      owner = after[0] ?? candidates[candidates.length - 1];
    }

    const bucket = placed.get(owner.id) ?? [];
    bucket.push(task);
    placed.set(owner.id, bucket);
  }

  for (const bucket of placed.values()) {
    bucket.sort((a, b) => a.seq - b.seq);
  }
  return placed;
}
