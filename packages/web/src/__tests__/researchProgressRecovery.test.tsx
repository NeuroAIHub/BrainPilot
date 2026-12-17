import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChatMessage } from "../contracts/backend";
import { buildRenderItems } from "../contexts/messageGroups";
import { buildTurnActivityGroups, pairToolResults } from "../components/chat/turnActivityGroups";
import { TurnActivity } from "../components/chat/TurnActivity";

vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));

const createdAt = "2026-12-15T10:00:00Z";
const prompt = (id: string): ChatMessage => ({ id, role: "user", content: "Research question", createdAt });
const terms = "eeg, theta";

function call(
  id: string,
  status: "failed" | "completed",
  input: unknown,
  agent = "analyst",
  toolName = "skill_search",
): ChatMessage[] {
  const common = { role: "assistant" as const, kind: "tool" as const, agent, toolName, createdAt, content: "" };
  return [
    { ...common, id, toolInput: input, toolStatus: status },
    { ...common, id: id + "-out", toolCallId: id, toolResult: status, toolStatus: status },
  ];
}

function summaries(messages: ChatMessage[], running = false) {
  const steps = buildRenderItems(pairToolResults(messages), running ? new Set(["analyst"]) : new Set(), true);
  const { rows } = buildTurnActivityGroups(steps);
  return rows.flatMap(group => {
    if (group.type !== "turnActivity") return [];
    const html = renderToStaticMarkup(<TurnActivity group={group} renderItem={() => null} />);
    return [html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1] ?? ""];
  });
}

const failed = call("a", "failed", { keywords: terms });
const retry = call("b", "completed", { mode: "query", keywords: terms });
const warning = "chat.turnActivity.failure";
const recovered = "chat.research.recovered";

describe("folded skill search outcomes", () => {
  it("recognizes the same expert retrying the same search with an explicit query mode", () => {
    const messages = [prompt("p"), ...failed, ...retry];
    expect(summaries(messages, true)[0]).toContain(recovered);
    const [summary] = summaries(messages);
    expect(summary).toContain("turn-activity__label");
    expect(summary).not.toContain(warning);
    expect(summary).not.toContain("chat.research.toolFailed");
  });

  it.each([
    ["different keywords", call("b", "completed", { mode: "query", keywords: "sleep" })],
    ["different expert", call("b", "completed", { mode: "query", keywords: terms }, "other")],
    ["unrelated tool", call("b", "completed", { keywords: terms }, "analyst", "read")],
    ["missing search parameters", call("b", "completed", {})],
    ["unidentified new failure", [...retry, ...call("c", "failed", undefined)]],
    ["another failure after the retry", [...retry, ...call("c", "failed", { mode: "query", keywords: terms })]],
    ["unresolved separate search", [...call("c", "failed", { keywords: "sleep" }), ...retry]],
  ] as const)("does not erase a failed step after %s", (_label, later) => {
    const messages = [prompt("p"), ...failed, ...later];
    const [summary] = summaries(messages);
    expect(summary).toContain(warning);
    expect(summary).not.toContain(recovered);
    expect(summaries(messages, true)[0]).not.toContain(recovered);
  });

  it("keeps failures in their original user turn", () => {
    const rows = summaries([prompt("p"), ...failed, prompt("q"), ...retry]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(warning);
    expect(rows[1]).not.toContain(warning);
    expect(rows[1]).not.toContain(recovered);
  });
});
