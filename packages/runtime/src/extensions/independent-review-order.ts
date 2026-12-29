/** Pi emits the completed assistant message before preparing any of its
 * tool calls. Retain only dispatch IDs for this agent and this batch. */
type Call = { type?: string; id?: string; name?: string };
interface ReviewOrderApi {
  on(event: "message_end", fn: (event: {message: {role: string; content?: unknown}}) => void): void;
  on(event: "turn_start" | "turn_end" | "agent_end", fn: () => void): void;
  on(event: "tool_call", fn: (event: {
    toolName: string; toolCallId: string; parentToolCallId?: string; input: Record<string, unknown>;
  }) => {block: true; reason: string} | void): void;
}

export function independentReviewOrder(pi: ReviewOrderApi): void {
  const pending = new Set<string>();
  const reset = () => pending.clear();
  pi.on("turn_start", reset);
  pi.on("turn_end", reset);
  pi.on("agent_end", reset);
  pi.on("message_end", ({message}) => {
    // A tool result may arrive before the next tool in the same message.
    if (message.role === "toolResult") return;
    reset();
    if (message.role !== "assistant" || !Array.isArray(message.content)) return;
    const calls = message.content.filter((part: Call) => part?.type === "toolCall");
    if (!calls.some(call => call.name === "write" || call.name === "edit")) return;
    for (const call of calls) {
      if (call.name === "dispatch_task" && typeof call.id === "string" && call.id) pending.add(call.id);
    }
  });
  pi.on("tool_call", ({toolName, toolCallId, parentToolCallId, input}) => {
    if (parentToolCallId || toolName !== "dispatch_task" || !pending.has(toolCallId)) return;
    // Mirror the dispatch tool's formal-review branch. No textual or path
    // heuristics: review_text does not identify which file it represents.
    if (String(input.to ?? "").trim() !== "auditor" ||
        !Object.keys(input).some(key => key.startsWith("review_"))) return;
    return {
      block: true,
      reason: "This review was not sent. Check that the write or edit succeeded and verify the exact saved version. Resolve any failure first, then request independent review in a separate batch.",
    };
  });
}
