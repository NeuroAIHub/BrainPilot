import { describe, expect, it, vi } from "vitest";
import { makeMethodReferenceExt } from "../extensions/method-reference.js";

type Api = Parameters<ReturnType<typeof makeMethodReferenceExt>>[0];
type Handler = Parameters<Api["on"]>[1];
const user = { role: "user", content: "method question" };
const call = (...ids: string[]) => ({
  role: "assistant",
  content: ids.map(id => ({ type: "toolCall", name: "read", id })),
});
const result = (id: string, isError = false) => ({ role: "toolResult", toolCallId: id, toolName: "read", isError });

function setup() {
  const active = vi.fn(() => ["skill_search"]);
  let context!: Handler;
  const render = vi.fn(async (text: string, _reuse: boolean) => text === user.content ? "approved" : undefined);
  makeMethodReferenceExt(render)({ getActiveTools: active, on: (_, hook) => { context = hook; } });
  return { context, render, active };
}

describe("current input only across tool exchanges", () => {
  it("keeps one block beside the user without separating calls from their results", async () => {
    const { context, render } = setup();
    const messages = [
      user, call("a", "b"), result("b"), result("a", true), call("c"), result("c"),
    ];
    const original = structuredClone(messages);
    const response = await context({ messages });
    expect(messages).toEqual(original);
    expect(render).toHaveBeenCalledWith(user.content, true);
    expect(response?.messages).toEqual([
      user, expect.objectContaining({ role: "custom", customType: "brainpilot-method-reference" }),
      ...original.slice(1),
    ]);
    expect(response?.messages.filter(m => m.role === "custom")).toHaveLength(1);
  });
  it("does not cross an orphan, partial batch, wrong tool, duplicate id or compaction boundary", async () => {
    const { context, render } = setup();
    for (const messages of [
      [user, result("a")],
      [user, call("a"), result("other")],
      [user, call("a", "b"), result("a")],
      [user, call("a"), { ...result("a"), toolName: "different" }],
      [user, call("a"), result("a"), result("a")],
      [user, call("a"), result("a"), call("a"), result("a")],
      [user, {role: "custom"}, call("a"), result("a")],
      [{ role: "compactionSummary" }, call("a"), result("a")],
      [call("a"), result("a")],
    ]) expect(await context({ messages })).toBeUndefined();
    expect(render).not.toHaveBeenCalled();
  });
  it("does not reuse an earlier question for a later message or host reminder", async () => {
    const { context, render } = setup();
    for (const content of ["new topic", "[SYSTEM-MESSAGE:workflow]"]) {
      const messages = [user, call("a"), result("a"), { role: "user", content }];
      expect(await context({ messages })).toBeUndefined();
      expect(render).toHaveBeenLastCalledWith(content, false);
    }
  });
  it("rechecks the active tool list after the read and before reusing a result", async () => {
    const { context, active } = setup();
    active.mockReturnValueOnce(["skill_search"]).mockReturnValue([]);
    expect(await context({ messages: [user] })).toBeUndefined();
    expect(await context({ messages: [user, call("a"), result("a")] })).toBeUndefined();
  });
});
