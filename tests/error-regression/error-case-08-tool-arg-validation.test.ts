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

  it("keeps the turn alive after validation fails so the model can correct and finish", async () => {
    const prompts: string[] = [];
    const bus = new EventBus();
    const captured: Array<Record<string, unknown>> = [];
    bus.subscribe((event) => captured.push(event as never));
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt(text: string) {
        prompts.push(text);
        listener?.({ type: "turn_start" });
        listener?.({
          type: "tool_execution_start",
          toolCallId: "tc-edit",
          toolName: "edit",
          args: { edits: [{ newText: "fixed", path: "report.md" }] },
        });
        listener?.({
          type: "tool_execution_end",
          toolCallId: "tc-edit",
          toolName: "edit",
          isError: true,
          result: "Validation failed for tool \"edit\": missing required parameter 'oldText'",
        });
        // The model receives that error and corrects the call in the same turn.
        listener?.({
          type: "tool_execution_start",
          toolCallId: "tc-edit-corrected",
          toolName: "edit",
          args: { path: "report.md", edits: [{ oldText: "before", newText: "fixed" }] },
        });
        listener?.({
          type: "tool_execution_end",
          toolCallId: "tc-edit-corrected",
          toolName: "edit",
          isError: false,
          result: "Successfully replaced 1 block(s) in report.md.",
        });
        listener?.({ type: "turn_end" });
        listener?.({ type: "agent_end", messages: [], willRetry: false });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "tool-validation-retry",
      name: "Engineer",
      role: "expert",
      session: session as never,
      bus,
    });

    await agent.prompt("edit the report");

    // The runtime does not inject a retry prompt; the model itself continues
    // inside the same Pi turn after receiving the validation error.
    expect(prompts).toHaveLength(1);
    expect(captured.filter((event) => event.type === "RUN_ERROR")).toHaveLength(0);
    expect(captured.filter((event) => event.type === "RUN_FINISHED")).toHaveLength(1);
    const callStarts = captured
      .filter((event) => event.type === "TOOL_CALL_START")
      .map((event) => event.tool_call_id);
    expect(callStarts).toEqual(["tc-edit", "tc-edit-corrected"]);
    const correctedResult = captured.find(
      (event) => event.type === "TOOL_CALL_RESULT" && event.tool_call_id === "tc-edit-corrected",
    );
    expect(correctedResult?.is_error).toBe(false);
    const failures = captured.filter(
      (event) => event.type === "system_message" && event.code === "TOOL_FAILED",
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]?.recoverable).toBe(true);
  });
});
