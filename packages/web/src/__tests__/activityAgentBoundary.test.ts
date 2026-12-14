import { describe, expect, it } from "vitest";
import { buildRenderItems } from "../contexts/messageGroups";
import type { ChatMessage } from "../contracts/backend";

/**
 * rc.4 S3 regression: a principal `bash` call was immediately followed by the
 * librarian's `complete_task` call. Activity grouping ignored the agent
 * boundary, merged both into one block owned by the principal, and the UI
 * rendered the expert's tool under "BrainPilot".
 */
function tool(over: Partial<ChatMessage> & { id: string; agent: string }): ChatMessage {
  return {
    role: "assistant",
    content: over.toolName ? `Tool: ${over.toolName}` : "Tool result",
    createdAt: new Date().toISOString(),
    streaming: false,
    kind: "tool",
    ...over,
  };
}

function agentsOfActivity(item: ReturnType<typeof buildRenderItems>[number]): string[] {
  if (item.type !== "activity") return [];
  return [...new Set(item.steps.map((step) => step.agent ?? "principal"))];
}

const messages: ChatMessage[] = [
  tool({ id: "p-bash", agent: "principal", toolName: "bash" }),
  tool({ id: "p-bash-result", agent: "principal", toolCallId: "p-bash", toolResult: "ok" }),
  tool({ id: "l-complete", agent: "librarian", toolName: "complete_task" }),
  tool({ id: "l-complete-result", agent: "librarian", toolCallId: "l-complete", toolResult: "done" }),
];

describe("activity blocks never mix agents", () => {
  it("splits a principal tool and an adjacent librarian tool into two blocks", () => {
    const items = buildRenderItems(messages);
    const activities = items.filter((item) => item.type === "activity");
    expect(activities).toHaveLength(2);
    expect(agentsOfActivity(activities[0]!)).toEqual(["principal"]);
    expect(agentsOfActivity(activities[1]!)).toEqual(["librarian"]);
    expect(activities[1]!.type === "activity" && activities[1]!.steps[0]!.toolName)
      .toBe("complete_task");
  });

  it("keeps the librarian block attributed to librarian in expert-group mode", () => {
    const items = buildRenderItems(messages, undefined, true);
    const activities = items.filter((item) => item.type === "activity");
    expect(activities).toHaveLength(2);
    expect(agentsOfActivity(activities[1]!)).toEqual(["librarian"]);
  });

  it("still merges consecutive steps from the same agent", () => {
    const items = buildRenderItems([
      tool({ id: "l1", agent: "librarian", toolName: "search" }),
      tool({ id: "l2", agent: "librarian", toolCallId: "l1", toolResult: "ok" }),
    ]);
    expect(items).toHaveLength(1);
    expect(agentsOfActivity(items[0]!)).toEqual(["librarian"]);
  });
});
