import { describe, expect, it } from "vitest";
import type { ChatMessage, SystemMessageView } from "../contracts/backend";
import { getLastTurnFailureHint, hasLastTurnPrincipalFailure } from "../components/session/lastTurnFailure";

const user: ChatMessage = { id: "u1", role: "user", content: "Read the table", createdAt: "2026-01-01T00:00:00Z" };
const text: ChatMessage = {
  ...user, id: "m1", role: "assistant", kind: "text", agent: "principal", content: "I will read the file.",
};
function failure(patch: Partial<SystemMessageView> = {}): ChatMessage {
  return {
    ...user, id: "failure", role: "system", kind: "system_message", content: "",
    systemMessage: {
      level: "error", message: "Request rejected (400)", agent: "principal",
      terminal: true, recoverable: false, code: "400002",
      details: "The request parameter tools[0].***.name is invalid or missing.", ...patch,
    },
  };
}
function expectClear(messages: ChatMessage[]) {
  expect(hasLastTurnPrincipalFailure(messages)).toBe(false);
  expect(getLastTurnFailureHint(messages)).toBeUndefined();
}

describe("last principal turn on the research process page", () => {
  it("recognizes an HTTP 400002 failure after a preliminary update", () => {
    const messages = [user, text, failure()];
    expect(hasLastTurnPrincipalFailure(messages)).toBe(true);
    expect(getLastTurnFailureHint(messages)).toBe("toolName");
  });

  it("clears a failure when a retry succeeds or a new question starts", () => {
    const failed = [user, failure()];
    expectClear([...failed, { ...text, content: "Result: 17" }]);
    expectClear([...failed, { ...user, id: "u2", content: "Try again" }]);
    expectClear([...failed, { ...user, id: "u2" }, text]);
  });

  it("never labels a tool-name error from an earlier turn as the current reason", () => {
    const current = failure({ code: "503", details: "Temporary overload", message: "Unavailable (503)" });
    const messages = [user, failure(), { ...user, id: "u2" }, current];
    expect(hasLastTurnPrincipalFailure(messages)).toBe(true);
    expect(getLastTurnFailureHint(messages)).toBeUndefined();
  });

  it("keeps the newest terminal failure when a second attempt fails differently", () => {
    const messages = [user, failure(), text, failure({ code: "503", details: "Busy", message: "Busy (503)" })];
    expect(hasLastTurnPrincipalFailure(messages)).toBe(true);
    expect(getLastTurnFailureHint(messages)).toBeUndefined();
  });

  it.each(["tool", "thinking", "progress"] as const)("does not confuse a %s record with a successful retry", (kind) => {
    expect(hasLastTurnPrincipalFailure([user, failure(), { ...text, kind }])).toBe(true);
  });

  it("does not clear a failure on another assistant's output, blank text, or unfinished text", () => {
    for (const item of [{ ...text, agent: "librarian" }, { ...text, content: " " }, { ...text, streaming: true }]) {
      expect(hasLastTurnPrincipalFailure([user, failure(), item])).toBe(true);
    }
  });

  it("ignores expert errors, warnings and nonterminal notices", () => {
    expectClear([user, failure({ agent: "librarian" })]);
    expectClear([user, { ...failure({ agent: undefined }), agent: "writer" }]);
    expectClear([user, failure({ terminal: false })]);
    expectClear([user, failure({ level: "warning" })]);
  });

  it("distinguishes the empty state from a fatal failure in a selected conversation", () => {
    expectClear([]);
    expectClear([failure()]);
    expectClear([user, text]);
    expect(hasLastTurnPrincipalFailure([user, failure({ level: "fatal" })])).toBe(true);
  });
});
