/**
 * Error case 09 — a tool call was truncated by the output-token limit.
 *
 * The skipped step must be visible ("跳过（输出过长）"), the turn must continue
 * through one bounded recovery, and the step must not silently disappear.
 */
import { describe, expect, it } from "vitest";
import { EventBus } from "../../packages/runtime/src/event-bus";
import { MasAgent, OUTPUT_TOOL_SKIPPED_MESSAGE } from "../../packages/runtime/src/mas-agent";

describe("error-case-09 output token limit", () => {
  it("marks the skipped step and finishes the turn instead of dropping it silently", async () => {
    const bus = new EventBus();
    const captured: Array<{ type: string; level?: string; message?: string; code?: string }> = [];
    bus.subscribe((event) => captured.push(event as never));

    const prompts: string[] = [];
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt(text: string) {
        prompts.push(text);
        listener?.({ type: "turn_start" });
        listener?.({ type: "message_start", message: { role: "assistant" } });
        listener?.({
          type: "message_end",
          message: { role: "assistant", stopReason: prompts.length === 1 ? "length" : "stop" },
        });
        listener?.({ type: "turn_end" });
        if (prompts.length > 1) listener?.({ type: "agent_end", messages: [], willRetry: false });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "output-limit",
      name: "Principal",
      role: "principal",
      session: session as never,
      bus,
    });

    await agent.prompt("write a very long report");

    const skipped = captured.find((event) => event.type === "system_message");
    expect(skipped?.code).toBe("OUTPUT_TOOL_SKIPPED");
    expect(skipped?.message).toBe(OUTPUT_TOOL_SKIPPED_MESSAGE);
    expect(skipped?.message).toContain("跳过");
    expect(skipped?.message).toContain("输出过长");
    // One bounded recovery prompt, then a normal finish — no terminal error.
    expect(prompts).toHaveLength(2);
    expect(captured.some((event) => event.type === "RUN_FINISHED")).toBe(true);
    expect(captured.some((event) => event.type === "RUN_ERROR")).toBe(false);
  });
});
