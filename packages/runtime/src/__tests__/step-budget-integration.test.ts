import { describe, expect, it } from "vitest";
import { SessionManager } from "../session-manager.js";
import { DEFAULT_RESUME_STEPS } from "../step-budget.js";
import type { AgentSessionFactory, IAgentSession, PiAgentEvent, SystemTool } from "../types.js";

interface FakeState {
  prompts: Array<{ agent: string; text: string }>;
  created: Record<string, number>;
  sessions: Record<string, FakeSession[]>;
  searches: number;
  progressEvery?: number;
  progressEvents: Array<{ step: number; summary: string }>;
  loopTurns: Record<string, number>;
  block: Record<string, Promise<void>>;
  unblock: Record<string, () => void>;
  history: Record<string, string[]>;
}

interface FakeSession extends IAgentSession {
  history: string[];
  tools: Map<string, SystemTool>;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

function fakeFactory(state: FakeState): AgentSessionFactory {
  return async ({ sessionId, agentName, systemTools }) => {
    state.created[agentName] = (state.created[agentName] ?? 0) + 1;
    const tools = new Map<string, SystemTool>(systemTools.map((tool) => [tool.name, tool]));
    tools.set("search_once", {
      name: "search_once",
      description: "fake search",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        state.searches += 1;
        return { content: [{ type: "text", text: `search hit ${state.searches}` }] };
      },
    });
    const listeners = new Set<(event: PiAgentEvent) => void>();
    const emit = (event: PiAgentEvent) => listeners.forEach((listener) => listener(event));
    const history: string[] = [];
    state.history[agentName] = history;
    let active = new Set(tools.keys());
    let streaming = false;
    let aborted = false;
    const pendingFollowUps: string[] = [];

    const session: FakeSession = {
      sessionId,
      get isStreaming() { return streaming; },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      setActiveToolsByName(names) {
        active = new Set(names.filter((name) => tools.has(name)));
      },
      async prompt(text, opts) {
        if (streaming && opts?.streamingBehavior === "followUp") {
          pendingFollowUps.push(text);
          return;
        }
        streaming = true;
        aborted = false;
        history.push(text);
        state.prompts.push({ agent: agentName, text });
        emit({ type: "agent_start" });
        emit({ type: "turn_start" });

        if (agentName === "principal") {
          const match = /\[\[tool:dispatch_task\s*(\{.*?\})\]\]/.exec(text);
          const dispatch = tools.get("dispatch_task");
          if (match && dispatch) {
            const id = `tc_dispatch_${state.prompts.length}`;
            const args = JSON.parse(match[1]!) as Record<string, unknown>;
            emit({ type: "tool_execution_start", toolCallId: id, toolName: "dispatch_task", args });
            const res = await dispatch.execute(args);
            emit({ type: "tool_execution_end", toolCallId: id, toolName: "dispatch_task", result: res.content[0]?.text, isError: res.isError ?? false });
          }
          emit({ type: "turn_end" });
          emit({ type: "agent_end", messages: [], willRetry: false });
          streaming = false;
          return;
        }

        const block = state.block[agentName];
        if (block) await block;
        if (aborted) {
          emit({ type: "agent_end", messages: [], willRetry: false });
          streaming = false;
          return;
        }
        const turns = state.loopTurns[agentName] ?? 8;
        for (let turn = 0; turn < turns && !aborted; turn += 1) {
          emit({ type: "turn_start" });
          const toolActive = active.has("search_once");
          const toolCallId = `tc_search_${agentName}_${turn}`;
          emit({ type: "tool_execution_start", toolCallId, toolName: "search_once", args: {} });
          if (toolActive) {
            const res = await tools.get("search_once")!.execute({});
            emit({ type: "tool_execution_end", toolCallId, toolName: "search_once", result: res.content[0]?.text, isError: false });
          } else {
            emit({ type: "tool_execution_end", toolCallId, toolName: "search_once", result: "tool search_once is not active on the final step", isError: true });
          }
          if (state.progressEvery && (turn + 1) % state.progressEvery === 0 && active.has("report_progress")) {
            const progressTool = tools.get("report_progress")!;
            const summary = `已找到 ${turn + 1} 篇候选，正在核验 DOI`;
            const progressId = `tc_progress_${turn}`;
            emit({ type: "tool_execution_start", toolCallId: progressId, toolName: "report_progress", args: { summary } });
            const res = await progressTool.execute({ summary });
            emit({ type: "tool_execution_end", toolCallId: progressId, toolName: "report_progress", result: res.content[0]?.text, isError: res.isError ?? false });
            state.progressEvents.push({ step: turn + 1, summary });
          }
          const text = toolActive
            ? `still searching at turn ${turn + 1}`
            : "已完成：已找到候选\n还差什么：预算用尽\n建议下一步：续做";
          emit({
            type: "message_end",
            message: { role: "assistant", content: [{ type: "text", text }], usage: { input: 1, output: 1, totalTokens: 2 } },
          });
          emit({ type: "turn_end" });
          if (!toolActive) break;
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
        emit({ type: "agent_end", messages: [], willRetry: false });
        streaming = false;
      },
      async abort() {
        aborted = true;
        state.unblock[agentName]?.();
      },
      dispose() { listeners.clear(); },
      history,
      tools,
    };
    (state.sessions[agentName] ??= []).push(session);
    return session;
  };
}

function newState(over: Partial<FakeState> = {}): FakeState {
  return {
    prompts: [],
    created: {},
    sessions: {},
    searches: 0,
    progressEvents: [],
    loopTurns: {},
    block: {},
    unblock: {},
    history: {},
    ...over,
  };
}

async function waitFor(predicate: () => boolean, timeout = 4000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function startDelegatedTask(state: FakeState, opts: { maxSteps: number; turns?: number }) {
  state.loopTurns.librarian = opts.turns ?? 20;
  const manager = new SessionManager({ persist: false, agentFactory: fakeFactory(state) });
  const session = await manager.createSession();
  await manager.sendMessage(
    session.id,
    `DELEGATE [[tool:dispatch_task {"to":"librarian","content":"find 3 papers and write docs/reports/x.md","max_steps":${opts.maxSteps}}]]`,
  );
  return { manager, session };
}

describe("step budget integration", () => {
  it("stops a model that keeps calling tools at the budget and hands back partial with no tools on the last step", async () => {
    const state = newState();
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 3 });
    try {
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const task = manager.listTasks(session.id)[0]!;
      expect(task).toMatchObject({
        status: "replied",
        outcome: "partial",
        partial: true,
        steps_used: 3,
        max_steps: 3,
      });
      expect(task.reply).toContain("已完成：");
      expect(task.reply).toContain("还差什么：");
      expect(task.reply).toContain("建议下一步：");
      // Turn 3 ran with only complete_task active: the search tool was rejected.
      expect(state.searches).toBe(2);
      // The same expert session was reused; no replacement agent/context.
      expect(state.created.librarian).toBe(1);
      // One host prompt contains all three model turns of the fake ReAct loop.
      expect(state.prompts.filter((item) => item.agent === "librarian")).toHaveLength(1);
    } finally {
      manager.shutdown();
    }
  });

  it("resumes a partial task on the same expert with appended budget and preserved context", async () => {
    const state = newState();
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 2, turns: 4 });
    try {
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const first = manager.listTasks(session.id)[0]!;
      expect(first.partial).toBe(true);
      const before = state.prompts.filter((item) => item.agent === "librarian").length;

      const resumed = await manager.resumeTask(session.id, "principal", first.id, 3, "再找两篇");
      expect(resumed.resumed).toBe(true);
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "pending");
      const pending = manager.listTasks(session.id)[0]!;
      expect(pending.max_steps).toBe(5);
      expect(pending.resume_count).toBe(1);
      expect(pending.steps_used).toBe(2);
      // The already-delivered partial text and artifacts survive the resume.
      expect(pending.partial_reply).toContain("已完成：");
      expect(first.reply).toContain("已完成：");

      await waitFor(() => state.prompts.filter((item) => item.agent === "librarian").length > before);
      const resumedPrompt = state.prompts.filter((item) => item.agent === "librarian").at(-1)!;
      expect(resumedPrompt.text).toContain('kind="resumed"');
      expect(resumedPrompt.text).toContain("Additional budget: 3 steps");
      expect(resumedPrompt.text).toContain("再找两篇");
      expect(resumedPrompt.text).toContain("do not repeat completed searches");

      // The same session object kept its previous history (context retained).
      expect(state.created.librarian).toBe(1);
      expect(state.sessions.librarian).toHaveLength(1);
      expect(state.sessions.librarian![0]!.history.length).toBeGreaterThan(1);
      expect(state.sessions.librarian![0]!.history.join("\n")).toContain("find 3 papers");
    } finally {
      manager.shutdown();
    }
  });

  it("appends the shared default budget when resume has no explicit override", async () => {
    const state = newState();
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 2, turns: 2 });
    try {
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const first = manager.listTasks(session.id)[0]!;
      expect(first.max_steps).toBe(2);
      // The HTTP/button path omits additional_steps; it must match the tool's
      // default and append exactly DEFAULT_RESUME_STEPS.
      const resumed = await manager.resumeTask(session.id, "principal", first.id);
      expect(resumed.resumed).toBe(true);
      expect(resumed.task?.max_steps).toBe(2 + DEFAULT_RESUME_STEPS);
      expect(resumed.task?.resume_count).toBe(1);
    } finally {
      manager.shutdown();
    }
  });

  it("keeps an interrupted task and resumes it in place without creating a new expert", async () => {
    const state = newState();
    const gate = deferred();
    state.block.librarian = gate.promise;
    state.unblock.librarian = gate.resolve;
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 6, turns: 20 });
    try {
      await waitFor(() => state.prompts.some((item) => item.agent === "librarian"));
      await manager.interrupt(session.id, "librarian");
      const interrupted = manager.listTasks(session.id)[0]!;
      expect(interrupted.status).toBe("pending");
      expect(interrupted.interrupted_at).toBeTypeOf("number");

      // "基于现有结果继续": same task, same expert, appended budget.
      state.block.librarian = undefined;
      state.unblock.librarian = () => {};
      const resumed = await manager.resumeTask(session.id, "principal", interrupted.id, 4, "continue from existing results");
      expect(resumed.resumed).toBe(true);
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const final = manager.listTasks(session.id)[0]!;
      expect(final.status).toBe("replied");
      expect(final.resume_count).toBe(1);
      expect(state.created.librarian).toBe(1);
      expect(state.sessions.librarian).toHaveLength(1);
      expect(state.sessions.librarian![0]!.history.length).toBeGreaterThan(1);
    } finally {
      gate.resolve();
      manager.shutdown();
    }
  });

  it("handles wrap-up racing completion without double-writing the reply", async () => {
    const state = newState();
    const gate = deferred();
    state.block.librarian = gate.promise;
    state.unblock.librarian = gate.resolve;
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 10, turns: 10 });
    try {
      await waitFor(() => state.prompts.some((item) => item.agent === "librarian"));
      const taskId = manager.listTasks(session.id)[0]!.id;
      const completeTool = state.sessions.librarian![0]!.tools.get("complete_task")!;
      const repliedOps: string[] = [];
      manager.subscribe(session.id, (event) => {
        if (event.type === "CUSTOM" && event.name === "task_state" && (event.value as { op?: string }).op === "replied") {
          repliedOps.push((event.value as { task: { id: string } }).task.id);
        }
      });
      const [complete, wrap] = await Promise.all([
        completeTool.execute({ task_id: taskId, reply: "final result", outcome: "final" }),
        manager.requestWrapUp(session.id, "librarian", taskId),
      ]);
      expect(complete.isError).toBeFalsy();
      const task = manager.listTasks(session.id)[0]!;
      expect(task.status).toBe("replied");
      expect(task.partial).toBe(false);
      expect(task.reply).toBe("final result");
      expect(repliedOps.filter((id) => id === taskId)).toHaveLength(1);
      expect((wrap as { wrapped: boolean }).wrapped === false || task.status === "replied").toBe(true);
    } finally {
      gate.resolve();
      manager.shutdown();
    }
  });

  it("allows only one concurrent resume after a handoff", async () => {
    const state = newState();
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 2, turns: 2 });
    try {
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const taskId = manager.listTasks(session.id)[0]!.id;
      const [a, b] = await Promise.all([
        manager.resumeTask(session.id, "principal", taskId, 2),
        manager.resumeTask(session.id, "principal", taskId, 2),
      ]);
      expect([a.resumed, b.resumed].filter(Boolean)).toHaveLength(1);
      const task = manager.listTasks(session.id)[0]!;
      expect(task.status).toBe("pending");
      expect(task.resume_count).toBe(1);
      expect(task.max_steps).toBe(4);
    } finally {
      manager.shutdown();
    }
  });

  it("emits expert-authored progress at the configured interval", async () => {
    const state = newState();
    state.progressEvery = 5;
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 12, turns: 20 });
    try {
      const progress: Array<{ step: number; summary: string; agent: string }> = [];
      manager.subscribe(session.id, (event) => {
        if (event.type === "CUSTOM" && event.name === "task_progress") {
          const value = event.value as { step: number; summary: string; agent: string };
          progress.push({ step: value.step, summary: value.summary, agent: value.agent });
        }
      });
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      expect(state.progressEvents.length).toBeGreaterThanOrEqual(2);
      expect(progress.length).toBe(state.progressEvents.length);
      expect(progress[0]).toMatchObject({ agent: "librarian", step: 5 });
      expect(progress[0]!.summary).toContain("已找到 5 篇候选");
      expect(progress[1]!.step).toBe(10);
    } finally {
      manager.shutdown();
    }
  });

  it("allows a second resume only after the resumed run was interrupted", async () => {
    const state = newState();
    const { manager, session } = await startDelegatedTask(state, { maxSteps: 2, turns: 2 });
    try {
      await waitFor(() => manager.listTasks(session.id)[0]?.status === "replied");
      const taskId = manager.listTasks(session.id)[0]!.id;
      const first = await manager.resumeTask(session.id, "principal", taskId, 2);
      expect(first.resumed).toBe(true);
      await waitFor(() => state.prompts.filter((item) => item.agent === "librarian").length >= 2);
      await manager.interrupt(session.id, "librarian");
      const interrupted = manager.listTasks(session.id)[0]!;
      expect(interrupted.status).toBe("pending");
      expect(interrupted.interrupted_at).toBeTypeOf("number");
      const second = await manager.resumeTask(session.id, "principal", taskId, 2);
      expect(second.resumed).toBe(true);
      const task = manager.listTasks(session.id)[0]!;
      expect(task.status).toBe("pending");
      expect(task.resume_count).toBe(2);
      expect(state.created.librarian).toBe(1);
    } finally {
      manager.shutdown();
    }
  });
});
