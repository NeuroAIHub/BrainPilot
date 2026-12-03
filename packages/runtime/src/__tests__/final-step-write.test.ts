import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import type {
  AgentSessionFactory,
  IAgentSession,
  PiAgentEvent,
  PromptOptions,
  SystemTool,
} from "../types.js";

const FINAL_TEXT = [
  "已完成：结果已写入 docs/reports/x.md。",
  "还差什么：无。",
  "建议下一步：审计。",
].join("\n");

interface ExpertState {
  active: string[];
  writes: number;
  aborts: number;
  finalPrompts: number;
  cwd: string;
}

class WriteExpert implements IAgentSession {
  readonly sessionId: string;
  readonly activeSnapshots: string[][] = [];
  private listeners = new Set<(event: PiAgentEvent) => void>();
  private active: Set<string>;
  private processing = false;
  private aborted = false;
  private pendingFollowUps: string[] = [];

  constructor(
    sessionId: string,
    private readonly cwd: string,
    private readonly tools: Map<string, SystemTool>,
    private readonly mode: "write-then-complete" | "loop-write",
    private readonly state: ExpertState,
  ) {
    this.sessionId = sessionId;
    this.active = new Set(tools.keys());
  }

  get isStreaming(): boolean { return this.processing; }

  subscribe(listener: (event: PiAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setThinkingLevel(): void {}

  setActiveToolsByName(names: string[]): void {
    this.active = new Set(names.filter((name) => this.tools.has(name)));
    this.activeSnapshots.push([...this.active]);
    this.state.active = [...this.active];
  }

  restoreActiveTools(): void {
    this.active = new Set(this.tools.keys());
  }

  private emit(event: PiAgentEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private text(text: string): void {
    this.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text }],
        usage: { input: 1, output: 1, totalTokens: 2 },
      },
    });
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<void> {
    const tool = this.tools.get(name);
    if (!tool) return;
    const id = `tc_${name}_${this.state.writes}_${Math.random().toString(36).slice(2, 7)}`;
    this.emit({ type: "tool_execution_start", toolCallId: id, toolName: name, args });
    const result = await tool.execute(args);
    this.emit({
      type: "tool_execution_end",
      toolCallId: id,
      toolName: name,
      result: result.content.map((item) => item.text).join(""),
      isError: result.isError ?? false,
    });
  }

  async prompt(text: string, opts?: PromptOptions): Promise<void> {
    if (this.processing && opts?.streamingBehavior === "followUp") {
      this.pendingFollowUps.push(text);
      return;
    }
    this.processing = true;
    this.aborted = false;
    this.lastTaskText = text;
    this.emit({ type: "agent_start" });
    this.emit({ type: "turn_start" });
    await this.callTool("search_once", { q: "theta" });
    this.text("检索完成，准备交回。");
    this.emit({ type: "turn_end" });

    // The host injects the final instruction from the turn_end handler.
    while (this.pendingFollowUps.length > 0 && !this.aborted) {
      const followUp = this.pendingFollowUps.shift()!;
      this.state.finalPrompts += 1;
      expect(followUp).toContain("step-budget-final");
      await this.runFinal();
    }
    if (!this.aborted) this.emit({ type: "agent_end", messages: [] });
    this.processing = false;
  }

  private async runFinal(): Promise<void> {
    const taskId = /task_id="([^"]+)"/.exec(this.lastTaskText)?.[1] ?? "task_000001";
    if (this.mode === "write-then-complete") {
      this.emit({ type: "turn_start" });
      this.state.active = [...this.active];
      // Final step: write is available, retrieval and MCP are not.
      expect(this.active.has("write")).toBe(true);
      expect(this.active.has("edit")).toBe(true);
      expect(this.active.has("complete_task")).toBe(true);
      expect(this.active.has("search_once")).toBe(false);
      expect(this.active.has("mcp__demo__tool")).toBe(false);
      await this.callTool("write", {
        path: "docs/reports/x.md",
        content: FINAL_TEXT,
      });
      await this.callTool("complete_task", {
        task_id: taskId,
        outcome: "final",
        reply: FINAL_TEXT,
      });
      this.text(FINAL_TEXT);
      this.emit({ type: "turn_end" });
      this.emit({ type: "agent_end", messages: [] });
      this.aborted = true;
      return;
    }

    // Misbehaving model: keep writing files and never call complete_task.
    for (let turn = 0; turn < 6 && !this.aborted; turn += 1) {
      this.emit({ type: "turn_start" });
      this.state.active = [...this.active];
      expect(this.active.has("write")).toBe(true);
      expect(this.active.has("search_once")).toBe(false);
      await this.callTool("write", {
        path: `docs/reports/loop-${turn}.md`,
        content: `turn ${turn}`,
      });
      this.text(`still writing turn ${turn}`);
      this.emit({ type: "turn_end" });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  private lastTaskText = "";

  async abort(): Promise<void> {
    this.state.aborts += 1;
    this.aborted = true;
  }

  dispose(): void { this.listeners.clear(); }
}

function systemTool(
  name: string,
  execute: (args: Record<string, unknown>) => Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }>,
  parameters: Record<string, unknown> = { type: "object", properties: {} },
): SystemTool {
  return { name, description: name, parameters, execute };
}

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bp-final-write-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function factoryFor(mode: "write-then-complete" | "loop-write", state: ExpertState): AgentSessionFactory {
  return async (params) => {
    if (params.agentName === "principal") return mockAgentFactory(params);
    const tools = new Map(params.systemTools.map((tool) => [tool.name, tool]));
    tools.set("search_once", systemTool("search_once", async () => ({
      content: [{ type: "text", text: "3 candidates" }],
    })));
    tools.set("mcp__demo__tool", systemTool("mcp__demo__tool", async () => ({
      content: [{ type: "text", text: "external result" }],
    })));
    const writeTool = systemTool("write", async (args) => {
      state.writes += 1;
      const path = join(params.cwd, String(args.path ?? "out.md"));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, String(args.content ?? ""), "utf8");
      return { content: [{ type: "text", text: `wrote ${path}` }] };
    });
    tools.set("write", writeTool);
    tools.set("edit", systemTool("edit", async () => ({
      content: [{ type: "text", text: "edited" }],
    })));
    state.cwd = params.cwd;
    return new WriteExpert(params.sessionId, params.cwd, tools, mode, state);
  };
}

async function waitFor(predicate: () => boolean, timeout = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("final step file writes", () => {
  it("lets the expert write the file and then complete_task on the final turn", async () => {
    const state: ExpertState = { active: [], writes: 0, aborts: 0, finalPrompts: 0, cwd: "" };
    const manager = new SessionManager({
      persist: false,
      dataRoot: root,
      agentFactory: factoryFor("write-then-complete", state),
    });
    const session = await manager.createSession();
    try {
      await manager.sendMessage(
        session.id,
        `[[tool:dispatch_task {"to":"librarian","content":"find papers","max_steps":1}]]`,
      );
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const task = manager.listTasks(session.id)[0]!;
      expect(task).toMatchObject({ status: "replied", outcome: "final", steps_used: 1 });
      expect(state.writes).toBe(1);
      expect(state.finalPrompts).toBe(1);
      const file = join(state.cwd, "docs/reports/x.md");
      expect(await readFile(file, "utf8")).toBe(FINAL_TEXT);
    } finally {
      manager.shutdown();
    }
  });

  it("hard-stops an expert that keeps writing instead of handing back", async () => {
    const state: ExpertState = { active: [], writes: 0, aborts: 0, finalPrompts: 0, cwd: "" };
    const manager = new SessionManager({
      persist: false,
      dataRoot: root,
      agentFactory: factoryFor("loop-write", state),
    });
    const session = await manager.createSession();
    try {
      await manager.sendMessage(
        session.id,
        `[[tool:dispatch_task {"to":"librarian","content":"find papers","max_steps":1}]]`,
      );
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const task = manager.listTasks(session.id)[0]!;
      expect(task).toMatchObject({ status: "replied", outcome: "partial", partial: true });
      expect(task.steps_used).toBe(4);
      expect(state.aborts).toBe(1);
      expect(state.finalPrompts).toBe(1);
      expect(state.writes).toBeGreaterThanOrEqual(3);
    } finally {
      manager.shutdown();
    }
  });
});
