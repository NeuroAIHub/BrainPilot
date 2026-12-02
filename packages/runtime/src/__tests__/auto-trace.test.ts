import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { createServer } from "../server.js";
import type { AgentSessionFactory, IAgentSession, PiAgentEvent } from "../types.js";
import type { TraceNode } from "@brainpilot/protocol";

async function waitFor(predicate: () => boolean, timeout = 5_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

type Emit = (event: PiAgentEvent) => void;

function nodeTitle(nodes: TraceNode[], type: string, agent?: string): TraceNode | undefined {
  return nodes.find((node) => node.type === type && (!agent || node.agent === agent));
}

describe("automatic Process trace capture", () => {
  it("records a mock multi-step run with a delegation and a tool node", async () => {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    try {
      const session = await manager.createSession({ title: "auto trace mock" });
      await manager.sendMessage(session.id, '[[tool:skill_search {"mode":"query","query":"theta oscillations"}]]');
      await waitFor(() => manager.getSessionState(session.id)?.workState.active === false);
      await manager.sendMessage(session.id, '[[tool:dispatch_task {"to":"librarian","content":"research hippocampal theta"}]]');
      await waitFor(() => manager.listTasks(session.id).length === 1);
      await new Promise((resolve) => setTimeout(resolve, 250));
      const graph = manager.getTrace(session.id)!;
      expect(graph.nodes.length).toBeGreaterThan(1);
      expect(nodeTitle(graph.nodes, "tool", "principal")).toMatchObject({
        type: "tool",
        metadata: expect.objectContaining({ auto: true, category: "knowledge" }),
      });
      expect(nodeTitle(graph.nodes, "delegation", "principal")).toMatchObject({
        title: "委派给 librarian",
        metadata: expect.objectContaining({ taskId: "task_000001", to: "librarian" }),
      });
    } finally {
      await manager.shutdownAndSave();
    }
  });

  it("aggregates tool calls, attaches files, and reloads the same graph over HTTP", async () => {
    const root = await mkdtemp(join(tmpdir(), "bp-auto-trace-"));
    let manager: SessionManager | undefined;
    try {
      const factory: AgentSessionFactory = async ({ sessionId, agentName, systemTools }) => {
        const tools = new Map(systemTools.map((tool) => [tool.name, tool]));
        const listeners = new Set<(event: PiAgentEvent) => void>();
        const emit: Emit = (event) => listeners.forEach((listener) => listener(event));
        const direct = async (tool: string, args: Record<string, unknown>, result: unknown) => {
          const id = `tc_${tool}_${Math.random().toString(36).slice(2)}`;
          emit({ type: "tool_execution_start", toolCallId: id, toolName: tool, args });
          emit({ type: "tool_execution_end", toolCallId: id, toolName: tool, result, isError: false });
        };
        const call = async (tool: string, args: Record<string, unknown>) => {
          const id = `tc_${tool}_${Math.random().toString(36).slice(2)}`;
          emit({ type: "tool_execution_start", toolCallId: id, toolName: tool, args });
          const implementation = tools.get(tool);
          if (!implementation) {
            emit({ type: "tool_execution_end", toolCallId: id, toolName: tool, result: `tool ${tool} unavailable`, isError: true });
            return;
          }
          const result = await implementation.execute(args);
          emit({
            type: "tool_execution_end",
            toolCallId: id,
            toolName: tool,
            result: result.content.map((item) => item.text).join(""),
            isError: result.isError ?? false,
          });
        };
        const session: IAgentSession = {
          sessionId,
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
          async prompt(text) {
            emit({ type: "agent_start" });
            emit({ type: "turn_start" });
            if (agentName === "principal" && text.includes("DELEGATE")) {
              await call("dispatch_task", { to: "librarian", content: "Find theta literature" });
            } else if (agentName === "librarian") {
              const taskId = text.match(/task_id="(task_\d+)"/)?.[1];
              await direct("read", { path: "inputs/paper-a.md" }, "paper A");
              await direct("read", { path: "inputs/paper-b.md" }, "paper B");
              await direct("read", { path: "inputs/paper-c.md" }, "paper C");
              await direct("write", { path: "docs/reports/theta.md", content: "theta review" }, "Wrote docs/reports/theta.md");
              if (taskId) {
                await call("complete_task", {
                  task_id: taskId,
                  reply: "Saved the review to docs/reports/theta.md",
                });
              }
            }
            emit({ type: "turn_end" });
            emit({ type: "agent_end", messages: [], willRetry: false });
          },
          async abort() {},
          dispose() {},
        };
        return session;
      };

      manager = new SessionManager({ dataRoot: root, persist: true, agentFactory: factory });
      const session = await manager.createSession({ title: "auto trace reload" });
      await manager.sendMessage(session.id, "DELEGATE the literature search");
      await waitFor(() => manager!.listTasks(session.id)[0]?.status === "replied");
      await waitFor(() => manager!.getSessionState(session.id)?.workState.active === false);
      await new Promise((resolve) => setTimeout(resolve, 40));

      const before = manager.getTrace(session.id)!;
      const delegation = nodeTitle(before.nodes, "delegation", "principal")!;
      const fileNode = nodeTitle(before.nodes, "tool", "librarian")!;
      expect(before.nodes.length).toBe(3);
      expect(delegation).toMatchObject({
        status: "completed",
        metadata: expect.objectContaining({ taskStatus: "replied" }),
        artifacts: expect.arrayContaining([expect.objectContaining({ path: "docs/reports/theta.md" })]),
      });
      expect(fileNode).toMatchObject({
        title: "处理文件",
        status: "completed",
        parentIds: expect.arrayContaining([delegation.id]),
        toolCalls: expect.arrayContaining(["read", "write"]),
        metadata: expect.objectContaining({ callCount: 4, errorCount: 0, category: "file" }),
        artifacts: expect.arrayContaining([expect.objectContaining({ path: "docs/reports/theta.md" })]),
      });
      expect(fileNode.metadata?.toolCalls).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "write", args: expect.objectContaining({ path: "docs/reports/theta.md" }) }),
        expect.objectContaining({ name: "read", args: expect.objectContaining({ path: "inputs/paper-a.md" }) }),
      ]));
      expect(fileNode.title).not.toContain("docs/reports/theta.md");

      const httpTrace = await createServer({ manager }).app.request(`/sessions/${session.id}/trace`);
      expect(httpTrace.status).toBe(200);
      const served = await httpTrace.json() as { nodes: TraceNode[] };
      expect(served.nodes.map((node) => node.id).sort()).toEqual(before.nodes.map((node) => node.id).sort());
      const persisted = JSON.parse(await readFile(join(root, ".bp", session.id, "trace.json"), "utf8")) as { nodes: TraceNode[] };
      expect(persisted.nodes.map((node) => node.id).sort()).toEqual(before.nodes.map((node) => node.id).sort());

      await manager.shutdownAndSave();
      manager = undefined;

      const restored = new SessionManager({ dataRoot: root, persist: true, agentFactory: factory });
      await restored.restoreFromDisk();
      const after = restored.getTrace(session.id)!;
      expect(after.nodes.map((node) => ({ id: node.id, title: node.title, type: node.type, status: node.status })))
        .toEqual(before.nodes.map((node) => ({ id: node.id, title: node.title, type: node.type, status: node.status })));
      expect(nodeTitle(after.nodes, "tool", "librarian")?.metadata?.callCount).toBe(4);
      await restored.shutdownAndSave();
    } finally {
      if (manager) await manager.shutdownAndSave();
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
