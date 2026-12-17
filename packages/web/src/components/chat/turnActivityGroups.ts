import type { ChatMessage } from "../../contracts/backend";
import type { TaskRecord } from "@brainpilot/protocol";
import type { RenderItem } from "../../contexts/messageGroups";
import { placeTaskResultCards, taskResultGroups } from "./taskResultPlacement";

export interface TurnActivityGroup {
  type: "turnActivity";
  id: string;
  items: RenderItem[];
  agents: Set<string>;
  streaming: boolean;
  current: boolean;
  failed: boolean;
  results: TaskRecord[];
}

type Single = Extract<RenderItem, { type: "single" }>;
export type TurnRenderItem = TurnActivityGroup | Single;

function background(item: RenderItem): boolean {
  if (item.type !== "single") return true;
  const m = item.message;
  if (m.role === "user") return false;
  if (m.kind === "hook") return m.hookLevel === "debug" || m.hookLevel === "info";
  return m.kind === "progress" || m.kind === "status";
}

/**
 * The live reducer stores a tool call and its output separately. Pair by id
 * within one user turn only, retaining unmatched and ambiguous records.
 */
export function pairToolResults(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  const calls = new Map<string, number>();
  for (const m of messages) {
    if (m.role === "user") calls.clear();
    if (m.kind === "tool") {
      const pos = m.toolCallId ? calls.get(m.toolCallId) : undefined;
      if (pos !== undefined && m.toolResult !== undefined && m.toolInput === undefined) {
        const call = out[pos];
        if ((!m.agent || !call.agent || m.agent === call.agent) &&
            (!m.toolName || !call.toolName || m.toolName === call.toolName) &&
            call.toolResult === undefined) {
          out[pos] = { ...call, toolResult: m.toolResult, toolStatus: m.toolStatus ?? call.toolStatus };
          continue;
        }
      }
      if (m.toolResult === undefined) calls.set(m.id, out.length);
    }
    out.push(m);
  }
  return out;
}

type Section = Extract<RenderItem, { type: "expertGroup" }>;

// A known user turn has one entry per participant. A truncated transcript
// may start mid-conversation, so preserve segment boundaries before its first prompt.
function participantSections(group: TurnActivityGroup): Section[] {
  const sections = new Map<string, Section>();
  function add(item: RenderItem, segment: string) {
    if (item.type === "expertGroup") {
      item.items.forEach((child) => add(child, item.id));
      return;
    }
    const steps = item.type === "activity" ? item.steps : [item.message];
    const agent = steps[0]?.agent || "principal";
    const key = JSON.stringify([group.id, agent, group.id === "turn-history" ? segment : null]);
    let section = sections.get(key);
    if (!section) {
      section = { type: "expertGroup", id: key, items: [], agents: [agent], streaming: false };
      sections.set(key, section);
    }
    section.items.push(item);
    section.streaming ||= group.current && (item.type === "activity" ? item.streaming : Boolean(item.message.streaming));
    group.failed ||= steps.some((m) => m.toolStatus === "failed" || m.toolStatus === "interrupted");
  }
  group.items.forEach((item) => add(item, item.type === "single" ? item.message.id : item.id));
  return [...sections.values()];
}

/**
 * Only a user prompt opens a new turn. Keep text, questions and recovery cards
 * in place, reserving one slot at the first background event. The slot's key
 * survives a tool-only activity becoming an expert group during streaming.
 */
export function buildTurnActivityGroups(items: RenderItem[], tasks: readonly TaskRecord[] = []) {
  const rows: TurnRenderItem[] = [];
  const boundaries: Array<{ start: number; group?: TurnActivityGroup }> = [{ start: -Infinity }];
  let turn = boundaries[0];
  let turnId = "history";
  for (const item of items) {
    if (item.type === "single" && !background(item)) {
      if (item.message.role === "user") {
        if (turn.group) turn.group.current = false;
        turn = { start: Date.parse(item.message.createdAt) };
        turnId = "user-" + item.message.id;
        boundaries.push(turn);
      }
      rows.push(item);
      continue;
    }
    if (!turn.group) {
      turn.group = {
        type: "turnActivity", id: "turn-" + turnId, items: [], agents: new Set(),
        current: true, streaming: false, failed: false, results: [],
      };
      rows.push(turn.group);
    }
    const group = turn.group;
    group.items.push(item);
    group.streaming ||= item.type === "single" ? Boolean(item.message.streaming) : item.streaming;
    if (item.type === "expertGroup") {
      for (const agent of item.agents) group.agents.add(agent);
    } else {
      const agent = item.type === "activity" ? item.steps[0]?.agent : item.message.agent;
      if (agent && agent !== "principal") group.agents.add(agent);
    }
  }

  // Exact complete_task ids take precedence over timestamps. For older text-only
  // handoffs, bound the existing placement heuristic to the owning user turn:
  // its 2s clock-skew allowance must never select a later prompt's same expert.
  const byGroup = new Map<string, TaskRecord[]>();
  const owners = new Map<string, TurnActivityGroup>();
  for (const { group } of boundaries) {
    if (!group) continue;
    group.items = participantSections(group);
    if (!tasks.length) continue;
    for (const segment of taskResultGroups(group.items)) {
      for (const id of segment.completed) owners.set(id, group);
    }
  }
  const scoped = new Map<TurnActivityGroup, TaskRecord[]>();
  for (const task of tasks) {
    let owner = owners.get(task.id);
    if (!owner) {
      const at = task.completed_at ?? task.resumed_at ?? task.created_at;
      for (let i = boundaries.length - 1; i >= 0; i--) {
        if (boundaries[i].start <= at) {
          owner = boundaries[i].group;
          break;
        }
      }
    }
    if (!owner) continue;
    const bucket = scoped.get(owner) ?? [];
    bucket.push(task);
    scoped.set(owner, bucket);
  }
  for (const [group, records] of scoped) {
    for (const [id, placed] of placeTaskResultCards(group.items, records)) {
      byGroup.set(id, placed);
      group.results.push(...placed);
    }
  }
  return { rows, byGroup };
}
