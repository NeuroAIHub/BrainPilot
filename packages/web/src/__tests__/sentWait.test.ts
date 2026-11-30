import { describe, expect, it } from "vitest";
import { reduceSentWait, type SentWaitState } from "../components/chat/sentWait";

const accepted: SentWaitState = {
  sessionId: "s1",
  startedAt: 1_000,
  userMessageId: "u1",
};

describe("sent-wait display state", () => {
  it("starts only after the send is accepted", () => {
    expect(reduceSentWait(null, {
      type: "accepted",
      sessionId: "s1",
      userMessageId: "u1",
      atMs: 1_000,
    })).toEqual(accepted);
  });

  it("clears on the first model event", () => {
    expect(reduceSentWait(accepted, { type: "model-event" })).toBeNull();
  });

  it("clears when the turn reports an error", () => {
    expect(reduceSentWait(accepted, { type: "turn-error" })).toBeNull();
  });

  it("clears when the turn ends after the send started", () => {
    expect(reduceSentWait(accepted, { type: "turn-ended", atMs: 1_000 })).toBeNull();
    expect(reduceSentWait(accepted, { type: "turn-ended", atMs: 1_500 })).toBeNull();
    // A stale end timestamp from a previous turn keeps the line.
    expect(reduceSentWait(accepted, { type: "turn-ended", atMs: 999 })).toBe(accepted);
  });

  it("clears when the user stops the turn", () => {
    expect(reduceSentWait(accepted, { type: "stopped" })).toBeNull();
  });

  it("clears when switching to another conversation but not on the same one", () => {
    expect(reduceSentWait(accepted, { type: "session-changed", sessionId: "s2" })).toBeNull();
    expect(reduceSentWait(accepted, { type: "session-changed", sessionId: "s1" })).toBe(accepted);
  });
});
