/**
 * Error case 08 — edit/write/bash receives invalid arguments.
 *
 * Users must see "这一步失败了，正在换方式" (raw validation text only behind
 * details), and the agent should get a retryable structured failure so it can
 * correct the call once. The one-shot self-retry is still a model-layer gap,
 * so that half is recorded as an expected failure (`it.fails`).
 */
import { describe, expect, it } from "vitest";
import { EventBus } from "../../packages/runtime/src/event-bus";
import { MasAgent } from "../../packages/runtime/src/mas-agent";

function validationSession(prompts: string[]) {
  let listener: ((event: unknown) => void) | undefined;
  return {
    subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
    async prompt(text: string) {
      prompts.push(text);
      listener?.({ type: "turn_start" });
      listener?.({ type: "tool_execution_start", toolCallId: "tc-edit", toolName: "edit", args: { path: "" } });
      listener?.({
        type: "tool_execution_end",
        toolCallId: "tc-edit",
        toolName: "edit",
        isError: true,
        result: "edit failed: missing required parameter 'path'; invalid arguments for tool 'edit'",
      });
      listener?.({ type: "turn_end" });
      listener?.({ type: "agent_end", messages: [], willRetry: false });
    },
    async abort() {},
    dispose() {},
  };
}

describe("error-case-08 tool argument validation", () => {
  it("shows a recovery-shaped warning and keeps the raw validation text collapsed", async () => {
    const bus = new EventBus();
    const captured: Array<{ type: string; level?: string; message?: string; details?: string; code?: string }> = [];
    bus.subscribe((event) => captured.push(event as never));
    const agent = new MasAgent({
      sessionId: "tool-validation",
      name: "Engineer",
      role: "expert",
      session: validationSession([]) as never,
      bus,
    });

    await agent.prompt("edit the report");

    const warning = captured.find((event) => event.type === "system_message");
    expect(warning?.message).toBe("这一步失败了，正在换方式");
    expect(warning?.message).not.toMatch(/missing required|invalid arguments/);
    expect(warning?.details).toContain("missing required parameter");
    expect(warning?.code).toBe("TOOL_FAILED");
  });

  it.fails("retries the failed tool call once with corrected arguments", async () => {
    const prompts: string[] = [];
    const bus = new EventBus();
    const agent = new MasAgent({
      sessionId: "tool-validation-retry",
      name: "Engineer",
      role: "expert",
      session: validationSession(prompts) as never,
      bus,
    });
    await agent.prompt("edit the report");
    // Current behavior: the runtime does not inject a one-shot retry prompt.
    expect(prompts).toHaveLength(2);
  });
});
