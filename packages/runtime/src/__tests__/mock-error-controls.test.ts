/**
 * BP_MOCK prompt controls added for the error-card screenshots:
 *   [[write-denied]]   → a real durable-storage denial on a `write` tool result
 *   [[fail-no-reason]] → an error system message with an empty body
 *   [[slow:N]]         → N seconds of no events, then the normal reply
 *
 * They must be recognized only by MockAgentSession. A non-mock session sees the
 * same markers as ordinary prompt text.
 */
import { describe, expect, it, vi } from "vitest";
import {
  MOCK_FAIL_NO_REASON_CONTROL,
  MOCK_SLOW_CONTROL_RE,
  MOCK_WRITE_DENIED_CONTROL,
  MockAgentSession,
} from "../mock-agent.js";
import { MasAgent } from "../mas-agent.js";
import { EventBus } from "../event-bus.js";
import { denyEphemeralWriteReason } from "../managed-path-rewrite.js";
import type { PiAgentEvent } from "../types.js";

function capture(session: ConstructorParameters<typeof MasAgent>[0]["session"]) {
  const bus = new EventBus();
  const events: Array<Record<string, unknown>> = [];
  bus.subscribe((event) => events.push(event as unknown as Record<string, unknown>));
  const agent = new MasAgent({
    sessionId: "mock-controls",
    name: "Engineer",
    role: "expert",
    session,
    bus,
  });
  return { agent, events };
}

describe("mock error controls", () => {
  it("turns [[write-denied]] into the product-safe write-denied card", async () => {
    const session = new MockAgentSession({
      sessionId: "mock-controls",
      agentName: "Engineer",
      systemTools: [],
    });
    const { agent, events } = capture(session);

    await agent.prompt(`please ${MOCK_WRITE_DENIED_CONTROL}`);

    const card = events.find((event) => event.type === "system_message");
    expect(card).toBeDefined();
    expect(card?.code).toBe("TOOL_WRITE_DENIED");
    expect(card?.message).toBe("这个位置不能写。");
    expect(card?.details).toBeUndefined();

    // The tool result the model would retry against is still the exact denial.
    const result = events.find((event) => event.type === "TOOL_CALL_RESULT");
    expect(result?.content).toBe(
      denyEphemeralWriteReason("/root/.bp-root/workspaces/mock-session/report.md"),
    );
  });

  it("turns [[fail-no-reason]] into an empty error card", async () => {
    const session = new MockAgentSession({
      sessionId: "mock-controls",
      agentName: "Engineer",
      systemTools: [],
    });
    const { agent, events } = capture(session);

    await agent.prompt(`please ${MOCK_FAIL_NO_REASON_CONTROL}`);

    const card = events.find((event) => event.type === "system_message");
    expect(card).toBeDefined();
    expect(card?.level).toBe("error");
    expect(card?.message).toBe("");
    expect(card?.code).toBe("MOCK_FAIL_NO_REASON");
  });

  it("leaves both control strings as ordinary text outside mock mode", async () => {
    let listener: ((event: PiAgentEvent) => void) | undefined;
    const text = `run ${MOCK_WRITE_DENIED_CONTROL}, ${MOCK_FAIL_NO_REASON_CONTROL} and [[slow:1]] literally`;
    // A non-mock session: it streams the prompt back as assistant text and has
    // no mock control parser at all.
    const session = {
      sessionId: "real-session",
      isStreaming: false,
      subscribe(next: (event: PiAgentEvent) => void) {
        listener = next;
        return () => {};
      },
      async prompt() {
        listener?.({ type: "message_start", message: { role: "assistant", content: [] } });
        listener?.({
          type: "message_update",
          message: { role: "assistant", content: [] },
          assistantMessageEvent: { type: "text_delta", delta: text },
        });
        listener?.({
          type: "message_end",
          message: { role: "assistant", content: [{ type: "text", text }] },
        });
      },
      async abort() {},
      dispose() {},
    };
    const { agent, events } = capture(session as never);

    await agent.prompt(text);

    const content = events
      .filter((event) => event.type === "TEXT_MESSAGE_CONTENT")
      .map((event) => String(event.delta ?? ""))
      .join("");
    expect(content).toBe(text);
    expect(content).toContain(MOCK_WRITE_DENIED_CONTROL);
    expect(content).toContain(MOCK_FAIL_NO_REASON_CONTROL);
    expect(content).toContain("[[slow:1]]");
    expect(events.some((event) => event.type === "system_message")).toBe(false);
  });

  it("[[slow:N]] emits nothing for N seconds, then streams the normal reply", async () => {
    expect(MOCK_SLOW_CONTROL_RE.exec("测试一下 [[slow:25]]")?.[1]).toBe("25");
    vi.useFakeTimers();
    try {
      const session = new MockAgentSession({
        sessionId: "mock-controls",
        agentName: "Engineer",
        systemTools: [],
      });
      const events: PiAgentEvent[] = [];
      session.subscribe((event) => events.push(event));

      const prompt = session.prompt("测试一下 [[slow:25]]");
      await vi.advanceTimersByTimeAsync(24_999);
      // No agent_start/message_start either: silence means silence.
      expect(events).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(1);
      await prompt;

      expect(events[0]?.type).toBe("agent_start");
      const text = events
        .filter((event) => event.type === "message_update")
        .map((event) => event.assistantMessageEvent.delta)
        .join("");
      expect(text).toBe("mock reply from Engineer");
      expect(events.at(-1)?.type).toBe("agent_end");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop during the [[slow:N]] silence ends the prompt without events", async () => {
    vi.useFakeTimers();
    try {
      const session = new MockAgentSession({
        sessionId: "mock-controls",
        agentName: "Engineer",
        systemTools: [],
      });
      const events: PiAgentEvent[] = [];
      session.subscribe((event) => events.push(event));

      const prompt = session.prompt("测试一下 [[slow:60]]");
      await vi.advanceTimersByTimeAsync(15_000);
      await session.abort();
      await prompt;

      expect(events).toHaveLength(0);
      // The 60s timer was cancelled, so flushing it changes nothing.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(events).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
