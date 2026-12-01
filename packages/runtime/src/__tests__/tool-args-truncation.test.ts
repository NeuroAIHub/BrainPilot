/**
 * #24a item 4 — is a write call cut off at the output limit reported as a
 * missing-content validation failure?
 *
 * Reproduces the production shape "stopReason: length, the streamed write
 * arguments are a complete object containing only path" through Pi's real agent
 * loop. Pi must fail the call as truncated, not send the model a misleading
 * "missing required parameter content" validation error.
 */
import { describe, expect, it, vi } from "vitest";
import { runAgentLoop } from "@earendil-works/pi-agent-core";

const usage = {
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistantMessage(content: unknown[], stopReason: string) {
  return {
    role: "assistant",
    content,
    api: "anthropic-messages",
    provider: "fixture",
    model: "fixture",
    usage,
    stopReason,
    timestamp: Date.now(),
  };
}

function streamReply(message: unknown) {
  return {
    result: async () => message,
    async *[Symbol.asyncIterator]() { yield { type: "done", message }; },
  };
}

function fixtureTool(name: string, parameters: Record<string, unknown>) {
  return {
    name,
    label: name,
    description: name,
    parameters,
    execute: vi.fn(async () => ({ content: [{ type: "text", text: "executed" }] })),
  };
}

async function runTruncatedTurn(
  tool: ReturnType<typeof fixtureTool>,
  truncatedArguments: Record<string, unknown>,
) {
  const truncated = assistantMessage(
    [{ type: "toolCall", id: `tc-${tool.name}`, name: tool.name, arguments: truncatedArguments }],
    "length",
  );
  const finished = assistantMessage([{ type: "text", text: "recovered" }], "stop");
  let turns = 0;
  const events: Array<Record<string, unknown>> = [];
  await runAgentLoop(
    [{ role: "user", content: [{ type: "text", text: "write the report" }], timestamp: Date.now() }],
    { messages: [], tools: [tool as never] },
    {
      model: { api: "anthropic-messages", provider: "fixture", id: "fixture" },
      convertToLlm: (messages) => messages,
    } as never,
    async (event) => { events.push(event as never); },
    undefined,
    () => {
      turns += 1;
      return streamReply(turns === 1 ? truncated : finished) as never;
    },
  );
  return { events, turns };
}

function toolResultText(event: Record<string, unknown>): string {
  const result = event.result as { content?: Array<{ text?: string }> } | undefined;
  return (result?.content ?? []).map((part) => part.text ?? "").join("\n");
}

describe("#24a output-limit truncation", () => {
  it("reports a length-stopped write(path only) call as truncated, not as missing content", async () => {
    const write = fixtureTool("write", {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    });

    const { events, turns } = await runTruncatedTurn(write, { path: "report.md" });

    const end = events.find((event) => event.type === "tool_execution_end");
    expect(end).toBeDefined();
    expect(end!.isError).toBe(true);
    const text = toolResultText(end!);
    expect(text).toContain("was not executed");
    expect(text).toContain("output token limit");
    expect(text).not.toContain("Validation failed");
    expect(text).not.toContain("Missing required");
    expect(write.execute).not.toHaveBeenCalled();
    // The model gets the failure and continues in the same run; Pi made a
    // second provider turn, which is what production "改对了" paths rely on.
    expect(turns).toBe(2);
  });

  it("applies the same truncated-call handling to send_message's historical schema", async () => {
    const sendMessage = fixtureTool("send_message", {
      type: "object",
      properties: {
        content: { type: "string" },
        to: { type: "string" },
        msg_type: { type: "string", enum: ["result_deliver", "task_delegate"] },
      },
      required: ["content"],
    });

    const { events } = await runTruncatedTurn(sendMessage, { to: "principal", msg_type: "result_deliver" });

    const end = events.find((event) => event.type === "tool_execution_end");
    expect(end).toBeDefined();
    const text = toolResultText(end!);
    expect(text).toContain("output token limit");
    expect(text).not.toContain("content");
    expect(sendMessage.execute).not.toHaveBeenCalled();
  });
});
