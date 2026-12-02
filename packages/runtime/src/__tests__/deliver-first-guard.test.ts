import { describe, expect, it } from "vitest";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { MockAgentSession } from "../mock-agent.js";
import { DELIVER_FIRST_BLOCK_MESSAGE } from "../deliver-first.js";
import type { AgentSessionFactory, PiAgentEvent, PromptOptions, SystemTool } from "../types.js";

/**
 * A principal stand-in that can call a coordination tool BEFORE it writes any
 * user-facing text. MockAgentSession always streams its text first, so it
 * cannot reproduce "principal wants to ask the user first".
 */
class ToolFirstPrincipal {
  readonly sessionId: string;
  isStreaming = false;
  readonly history: string[] = [];
  /** Tool results observed on the expert-handoff turn, in call order. */
  readonly handoffToolResults: Array<{ tool: string; isError: boolean; text: string }> = [];
  private listeners = new Set<(event: PiAgentEvent) => void>();
  private readonly tools: Map<string, SystemTool>;

  constructor(
    sessionId: string,
    tools: SystemTool[],
    private readonly probe: "ask_user" | "dispatch_task",
  ) {
    this.sessionId = sessionId;
    this.tools = new Map(tools.map((tool) => [tool.name, tool]));
  }

  subscribe(listener: (event: PiAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setThinkingLevel(): void {}

  private emit(event: PiAgentEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private text(text: string): void {
    this.emit({ type: "message_start", message: { role: "assistant", content: [] } });
    this.emit({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
  }

  private async callTool(
    toolName: string,
    args: Record<string, unknown>,
    timeoutMs = 250,
  ): Promise<{ isError: boolean; text: string }> {
    const tool = this.tools.get(toolName);
    if (!tool) return { isError: true, text: `missing tool ${toolName}` };
    const id = `tc_${toolName}_${DateTimeSeed.next()}`;
    this.emit({ type: "tool_execution_start", toolCallId: id, toolName, args });
    const timeout = new Promise<{ isError: boolean; text: string }>((resolve) => {
      setTimeout(() => resolve({ isError: true, text: "TEST_TIMEOUT: tool blocked" }), timeoutMs);
    });
    const result = await Promise.race([
      tool.execute(args).then((res) => ({
        isError: res.isError === true,
        text: res.content.map((item) => item.text).join(""),
      })),
      timeout,
    ]);
    this.emit({
      type: "tool_execution_end",
      toolCallId: id,
      toolName,
      result: result.text,
      isError: result.isError,
    });
    return result;
  }

  async prompt(text: string, _opts?: PromptOptions): Promise<void> {
    this.history.push(text);
    this.isStreaming = true;
    this.emit({ type: "agent_start" });
    this.emit({ type: "turn_start" });
    try {
      const handoff = text.includes('kind="replied"');
      if (!handoff) {
        // An ordinary user turn may dispatch immediately.
        const result = await this.callTool("dispatch_task", {
          to: "librarian",
          content: 'find papers [[tool:complete_task {"task_id":"task_000001","outcome":"final","reply":"已完成：找到 3 篇。\\n还差什么：无。\\n建议下一步：可审计。 docs/reports/x.md"}]]',
        });
        this.text("已派单，等待专家结果。");
        return;
      }

      // Expert handoff: try the forbidden coordination tool BEFORE any text.
      const probe = this.probe;
      const probeArgs = probe === "ask_user"
        ? { question: "结果已经回来了，你想怎么继续？" }
        : { to: "auditor", content: "请审计 librarian 的结果" };
      const first = await this.callTool(probe, probeArgs);
      this.handoffToolResults.push({ tool: probe, ...first });

      // Now deliver to the user. This clears the guard.
      this.text("先交付：librarian 已完成并写入 docs/reports/x.md；还差什么：无。");

      // The same coordination tool is allowed after the delivery.
      const after = await this.callTool("dispatch_task", {
        to: "auditor",
        content: "请核对引用",
      }, 800);
      this.handoffToolResults.push({ tool: "dispatch_task_after", ...after });
    } finally {
      this.emit({ type: "turn_end" });
      this.emit({ type: "agent_end", messages: [] });
      this.isStreaming = false;
    }
  }

  async abort(): Promise<void> {}
  dispose(): void {}
}

const DateTimeSeed = { value: 0, next() { this.value += 1; return `${Date.now()}_${this.value}`; } };

function principalFactory(probe: "ask_user" | "dispatch_task", principal: { value?: ToolFirstPrincipal }) {
  const factory: AgentSessionFactory = async (params) => {
    if (params.agentName === "principal") {
      const session = new ToolFirstPrincipal(params.sessionId, params.systemTools, probe);
      principal.value = session;
      return session;
    }
    return mockAgentFactory(params) as Promise<MockAgentSession>;
  };
  return { factory, probe };
}

async function waitFor(predicate: () => boolean, timeout = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe.each(["ask_user", "dispatch_task"] as const)("deliver-first host guard (%s)", (probe) => {
  it("blocks the coordination tool before delivery and allows it afterwards", async () => {
    const principal: { value?: ToolFirstPrincipal } = {};
    const manager = new SessionManager({
      persist: false,
      agentFactory: principalFactory(probe, principal).factory,
    });
    const session = await manager.createSession();
    try {
      await manager.sendMessage(
        session.id,
        `PROBE=${probe} [[tool:dispatch_task {"to":"librarian","content":"find 3 papers"}]]`,
      );
      await waitFor(() => (principal.value?.handoffToolResults.length ?? 0) >= 2);

      const deliveryPrompt = principal.value!.history.find((text) => text.includes('kind="replied"'))!;
      expect(deliveryPrompt).toContain("[deliver-first]");
      expect(deliveryPrompt).toContain("Do not ask the user how to continue");

      const blocked = principal.value!.handoffToolResults[0]!;
      expect(blocked.tool).toBe(probe);
      expect(blocked.isError).toBe(true);
      expect(blocked.text).toContain(DELIVER_FIRST_BLOCK_MESSAGE);

      const allowed = principal.value!.handoffToolResults[1]!;
      expect(allowed.tool).toBe("dispatch_task_after");
      expect(allowed.isError).toBe(false);
      expect(allowed.text).toContain("dispatched to auditor");
    } finally {
      manager.shutdown();
    }
  });
});

describe("deliver-first guard scope", () => {
  it("does not block a dispatch from a new user-triggered turn", async () => {
    const principal: { value?: ToolFirstPrincipal } = {};
    const manager = new SessionManager({
      persist: false,
      agentFactory: principalFactory("dispatch_task", principal).factory,
    });
    const session = await manager.createSession();
    try {
      await manager.sendMessage(session.id, "ordinary user turn");
      // The user turn is allowed to dispatch (no handoff guard is armed). A
      // later handoff probe in this fixture may create a second task, so only
      // the first dispatch is under test here.
      await waitFor(() => manager.listTasks(session.id).length >= 1);
      // The first user turn dispatched normally (no expert handoff armed).
      const first = principal.value!.history[0]!;
      expect(first).not.toContain("[deliver-first]");
      expect(manager.listTasks(session.id).some((task) => task.assigned_to === "librarian")).toBe(true);
    } finally {
      manager.shutdown();
    }
  });
});
