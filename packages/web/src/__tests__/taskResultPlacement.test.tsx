import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskRecord } from "@brainpilot/protocol";
import type { ChatMessage } from "../contracts/backend";

vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) =>
      actual.translate("zh-CN", key, vars),
  };
});

vi.mock("../utils/api", () => ({
  api: { sessions: { resumeTask: vi.fn(async () => ({ resumed: true })) } },
}));

import { MessageStream } from "../components/chat/MessageStream";
import { buildRenderItems } from "../contexts/messageGroups";
import {
  placeTaskResultCards,
  taskResultGroups,
} from "../components/chat/taskResultPlacement";

const BASE = Date.UTC(2026, 11, 3, 0, 0, 0);
const at = (seconds: number, ms = 0): string => new Date(BASE + seconds * 1000 + ms).toISOString();

function tool(id: string, seconds: number, ms = 0): ChatMessage {
  return {
    id,
    role: "assistant",
    content: `Tool: ${id}`,
    createdAt: at(seconds, ms),
    agent: "librarian",
    kind: "tool",
    toolName: "read",
    toolInput: "{}",
  };
}

function principalText(id: string, seconds: number): ChatMessage {
  return {
    id,
    role: "assistant",
    content: "principal note",
    createdAt: at(seconds),
    agent: "principal",
    kind: "text",
  };
}

function completeTool(id: string, seconds: number, ms = 0): ChatMessage {
  return {
    id,
    role: "assistant",
    content: `Tool: ${id}`,
    createdAt: at(seconds, ms),
    agent: "librarian",
    kind: "tool",
    toolName: "complete_task",
    toolInput: JSON.stringify({ task_id: "task_000001", outcome: "partial", reply: THREE_SECTIONS }),
  };
}

function expertText(id: string, seconds: number, ms = 0): ChatMessage {
  return {
    id,
    role: "assistant",
    content: "expert note",
    createdAt: at(seconds, ms),
    agent: "librarian",
    kind: "text",
  };
}

// One librarian run split into three expert groups by principal messages.
const splitRun: ChatMessage[] = [
  tool("e1", 1),
  tool("e2", 2),
  expertText("et1", 2, 500),
  principalText("p1", 3),
  tool("e3", 4),
  tool("e4", 5),
  expertText("et2", 5, 500),
  principalText("p2", 6),
  tool("e5", 7),
  tool("e6", 7, 500),
  expertText("et3", 7, 600),
];

const THREE_SECTIONS = [
  "已完成：找到 3 篇并写入 docs/reports/x.md。",
  "还差什么：引用核验。",
  "建议下一步：派 auditor。",
].join("\n");

function task(over: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: "task_000001",
    seq: 1,
    created_by: "principal",
    assigned_to: "librarian",
    content: "find 3 papers",
    status: "replied",
    created_at: BASE,
    completed_at: BASE + 8_000,
    max_steps: 6,
    steps_used: 5,
    outcome: "partial",
    partial: true,
    partial_reply: THREE_SECTIONS,
    ...over,
  };
}

function render(tasks: TaskRecord[]): string {
  return renderToStaticMarkup(
    <MessageStream
      messages={splitRun}
      tasks={tasks}
      sessionId="session-1"
      groupExpertActivity
      showToolbarCount={false}
      showTiming={false}
    />,
  );
}

function count(markup: string, needle: string): number {
  return markup.split(needle).length - 1;
}

describe("one result card per task", () => {
  it("keeps the split run as three expert groups", () => {
    const items = buildRenderItems(splitRun, undefined, true);
    expect(items.filter((item) => item.type === "expertGroup")).toHaveLength(3);
  });

  it("places the card only in the segment where the task was handed back", () => {
    const items = buildRenderItems(splitRun, undefined, true);
    const groups = taskResultGroups(items);
    const placed = placeTaskResultCards(items, [task()]);
    const owners = groups.filter((group) => (placed.get(group.id)?.length ?? 0) > 0);
    expect(owners).toHaveLength(1);
    // Handback happened after the third segment's last expert step.
    expect(owners[0]!.id).toBe(groups[2]!.id);
    expect(placed.get(owners[0]!.id)).toHaveLength(1);
  });

  it("uses the complete_task task id before timestamps", () => {
    const withComplete = [...splitRun, completeTool("e7", 8)];
    const items = buildRenderItems(withComplete, undefined, true);
    const groups = taskResultGroups(items);
    // The ledger stamp is older than the last two segments; only the
    // complete_task(task_000001) call is an exact link to the task.
    const placed = placeTaskResultCards(items, [task({ completed_at: BASE + 2_500 })]);
    const owners = groups.filter((group) => (placed.get(group.id)?.length ?? 0) > 0);
    expect(owners).toHaveLength(1);
    expect(owners[0]!.id).toBe(groups[2]!.id);
  });

  it("renders exactly one partial card for a three-segment expert group", () => {
    const markup = render([task()]);
    expect(count(markup, "expert-group__summary")).toBe(3);
    expect(count(markup, "task-result__badge")).toBe(1);
  });

  it("still renders only one collapsed card after the task is resumed", () => {
    const resumed: TaskRecord = {
      ...task({
        status: "pending",
        outcome: undefined,
        partial: undefined,
        resume_count: 1,
        resumed_at: BASE + 9_000,
      }),
    };
    delete resumed.completed_at;
    const markup = render([resumed]);
    expect(count(markup, "expert-group__summary")).toBe(3);
    expect(count(markup, "task-result--collapsed")).toBe(1);
    expect(count(markup, "task-result__continue")).toBe(0);
  });

  it("renders one final card, not one per segment", () => {
    const final: TaskRecord = task({
      outcome: "final",
      partial: undefined,
      reply: THREE_SECTIONS,
    });
    const markup = render([final]);
    expect(count(markup, "expert-group__summary")).toBe(3);
    expect(count(markup, "task-result--final")).toBe(1);
    expect(count(markup, "task-result__continue")).toBe(0);
  });
});
