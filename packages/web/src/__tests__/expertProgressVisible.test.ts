import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../contracts/backend";
import { buildRenderItems } from "../contexts/messageGroups";

const base = { createdAt: "2026-12-02T14:00:00.000Z" };

describe("expert progress visibility", () => {
  it("keeps a progress row outside the collapsed expert group", () => {
    const messages: ChatMessage[] = [
      { ...base, id: "p", role: "assistant", agent: "librarian", kind: "progress", content: "已检索 12 篇候选，核实 5 个 DOI。", progressStep: 3, progressMax: 6 },
      { ...base, id: "a", role: "assistant", agent: "librarian", kind: "text", content: "交回当前结果。" },
    ];
    const items = buildRenderItems(messages, undefined, true);
    expect(items.some((item) => item.type === "single" && item.message.id === "p")).toBe(true);
    expect(items.some((item) => item.type === "expertGroup" && item.items.some((nested) =>
      nested.type === "single" && nested.message.id === "p"))).toBe(false);
  });
});
