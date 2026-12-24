import { expect, it } from "vitest";
import { SendMessageRequestSchema, SendMessageResponseSchema, SessionStateSnapshotSchema } from "../index.js";

const request = {
  type: "adjust_task", session_id: "s", run_id: "r", adjustment: "只留图",
  data: { uuid: "u", timestamp: "now" },
};

it("rejects partial, mixed and misdirected adjustment envelopes", () => {
  expect(SendMessageRequestSchema.parse(request)).toEqual(request);
  for (const invalid of [
    { content: "fallback" }, { agent: "writer" }, { run_id: "" }, { adjustment: " " },
    { data: {} }, { data: { uuid: " " } }, { data: { uuid: "u", extra: 1 } },
    { type: undefined, content: "fallback" },
  ]) expect(SendMessageRequestSchema.safeParse({ ...request, ...invalid }).success).toBe(false);
});

it("keeps existing untyped CLI and typed Web messages and distinguishes acceptance from consumption", () => {
  for (const body of [{ content: "hello", agent: "writer" },
    { type: "user_message", content: "hello", session_id: "s", data: request.data },
    { type: "user_input_response", session_id: "s", request_id: "q", answer: "A" }]) {
    expect(SendMessageRequestSchema.safeParse(body).success).toBe(true);
  }
  const ack = { accepted: true, queued: true, runId: "r", delivery: "steer", duplicate: true };
  expect(SendMessageResponseSchema.parse(ack)).toEqual(ack);
  const old = { active: true, runId: "r" };
  for (const runState of [old, { ...old, canAdjust: true }]) {
    expect(SessionStateSnapshotSchema.shape.runState.parse(runState)).toEqual(runState);
  }
});
