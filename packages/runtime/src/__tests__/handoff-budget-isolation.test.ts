import { describe, expect, it } from "vitest";
import { SessionManager } from "../session-manager.js";
import type {
  AgentSessionFactory,
  IAgentSession,
  PiAgentEvent,
  PromptOptions,
  SystemTool,
} from "../types.js";

type Handler = (expert: ControlledExpert) => Promise<void>;

interface HarnessState {
  principal?: PrincipalStub;
  expert?: ControlledExpert;
  handlers: Handler[];
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

async function waitFor(predicate: () => boolean, label: string, timeout = 4000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function replyFor(name: string): string {
  return `已完成：${name} 已交付。\n还差什么：无。\n建议下一步：验收。`;
}

function fullTools(expert: ControlledExpert): string[] {
  return [...expert.initialTools].sort();
}

function activeTools(expert: ControlledExpert): string[] {
  return [...expert.active].sort();
}

class PrincipalStub implements IAgentSession {
  readonly sessionId: string;
  readonly tools: Map<string, SystemTool>;
  private listeners = new Set<(event: PiAgentEvent) => void>();
  private streaming = false;

  constructor(params: { sessionId: string; systemTools: SystemTool[] }) {
    this.sessionId = params.sessionId;
    this.tools = new Map(params.systemTools.map((tool) => [tool.name, tool]));
  }

  get isStreaming(): boolean { return this.streaming; }
  subscribe(listener: (event: PiAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  setThinkingLevel(): void {}
  setActiveToolsByName(): void {}
  restoreActiveTools(): void {}
  dispose(): void { this.listeners.clear(); }
  async abort(): Promise<void> {}
  async prompt(): Promise<void> {
    this.streaming = true;
    this.streaming = false;
  }
}

class ControlledExpert implements IAgentSession {
  readonly sessionId: string;
  readonly tools: Map<string, SystemTool>;
  readonly initialTools: string[];
  active: Set<string>;
  readonly history: string[] = [];
  readonly followUps: string[] = [];
  readonly restrictions: string[][] = [];
  private readonly listeners = new Set<(event: PiAgentEvent) => void>();
  private readonly handlers: Handler[];
  private processing = false;

  constructor(
    params: { sessionId: string; systemTools: SystemTool[] },
    handlers: Handler[],
  ) {
    this.sessionId = params.sessionId;
    this.handlers = handlers;
    this.tools = new Map(params.systemTools.map((tool) => [tool.name, tool]));
    this.initialTools = [...this.tools.keys()];
    this.active = new Set(this.initialTools);
  }

  get isStreaming(): boolean { return this.processing; }
  subscribe(listener: (event: PiAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  setThinkingLevel(): void {}
  setActiveToolsByName(names: string[]): void {
    this.restrictions.push([...names]);
    this.active = new Set(names.filter((name) => this.tools.has(name)));
  }
  restoreActiveTools(): void {
    this.active = new Set(this.initialTools);
  }
  dispose(): void { this.listeners.clear(); }

  emit(event: PiAgentEvent): void {
    for (const listener of this.listeners) listener(event);
  }
  emitAgentStart(): void { this.emit({ type: "agent_start" }); }
  emitTurnStart(): void { this.emit({ type: "turn_start" }); }
  emitTurnEnd(): void { this.emit({ type: "turn_end" }); }
  emitAgentEnd(): void {
    this.emit({ type: "agent_end", messages: [], willRetry: false });
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ isError: boolean; text: string }> {
    const tool = this.tools.get(name);
    const toolCallId = `tc_${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({ type: "tool_execution_start", toolCallId, toolName: name, args });
    if (!tool) {
      const result = `missing tool ${name}`;
      this.emit({ type: "tool_execution_end", toolCallId, toolName: name, result, isError: true });
      return { isError: true, text: result };
    }
    try {
      const result = await tool.execute(args);
      const text = result.content.map((item) => item.text).join("");
      this.emit({
        type: "tool_execution_end",
        toolCallId,
        toolName: name,
        result: text,
        isError: result.isError === true,
      });
      return { isError: result.isError === true, text };
    } catch (err) {
      const text = String((err as { message?: string })?.message ?? err);
      this.emit({ type: "tool_execution_end", toolCallId, toolName: name, result: text, isError: true });
      return { isError: true, text };
    }
  }

  completeTask(taskId: string, reply: string, outcome = "final") {
    return this.callTool("complete_task", { task_id: taskId, reply, outcome });
  }

  async abort(): Promise<void> {
    // No long-running stream in these fixtures; prompt handlers observe gates.
  }

  async prompt(text: string, opts?: PromptOptions): Promise<void> {
    this.history.push(text);
    if (this.processing && opts?.streamingBehavior === "followUp") {
      this.followUps.push(text);
      return;
    }
    this.processing = true;
    try {
      const handler = this.handlers.shift();
      if (handler) await handler(this);
    } finally {
      this.processing = false;
    }
  }
}

interface Harness {
  manager: SessionManager;
  state: HarnessState;
  sessionId: string;
  events: Array<{ op: string; taskId?: string; stepsUsed?: number; outcome?: string; status?: string }>;
  dispatch: (to: string, content: string, maxSteps: number) => Promise<string>;
}

async function setup(): Promise<Harness> {
  const state: HarnessState = { handlers: [] };
  const factory: AgentSessionFactory = async (params) => {
    if (params.agentName === "principal") {
      const principal = new PrincipalStub(params);
      state.principal = principal;
      return principal;
    }
    const expert = new ControlledExpert(params, state.handlers);
    state.expert = expert;
    return expert;
  };
  const manager = new SessionManager({ persist: false, agentFactory: factory });
  const session = await manager.createSession();
  await manager.sendMessage(session.id, "init");

  const events: Harness["events"] = [];
  manager.subscribe(session.id, (event) => {
    if (event.type !== "CUSTOM" || event.name !== "task_state") return;
    const value = event.value as {
      op?: string;
      task?: { id?: string; steps_used?: number; outcome?: string; status?: string };
    };
    events.push({
      op: value.op ?? "",
      taskId: value.task?.id,
      stepsUsed: value.task?.steps_used,
      outcome: value.task?.outcome,
      status: value.task?.status,
    });
  });

  const dispatch = async (to: string, content: string, maxSteps: number): Promise<string> => {
    const tool = state.principal?.tools.get("dispatch_task");
    if (!tool) throw new Error("missing dispatch_task tool");
    const result = await tool.execute({ to, content, max_steps: maxSteps });
    const text = result.content.map((item) => item.text).join("");
    if (result.isError) throw new Error(`dispatch failed: ${text}`);
    const match = /task_\d+/.exec(text);
    if (!match) throw new Error(`dispatch returned no task id: ${text}`);
    return match[0];
  };

  return { manager, state, sessionId: session.id, events, dispatch };
}

function expertOf(harness: Harness): ControlledExpert {
  const expert = harness.state.expert;
  if (!expert) throw new Error("expert session was not created");
  return expert;
}

function directivesOf(harness: Harness): { injected: string[]; restrictions: string[][] } {
  const expert = harness.state.expert;
  return {
    injected: expert
      ? expert.followUps.filter((text) => /step-budget|task-progress/.test(text))
      : [],
    restrictions: expert ? [...expert.restrictions] : [],
  };
}

async function settleTask(harness: Harness, taskId: string, status: string): Promise<void> {
  await waitFor(
    () => harness.manager.listTasks(harness.sessionId).find((task) => task.id === taskId)?.status === status,
    `${taskId} ${status}`,
  );
  await waitFor(() => !expertOf(harness).isStreaming, "expert idle");
  await new Promise((resolve) => setTimeout(resolve, 30));
}

async function withHarness(run: (harness: Harness) => Promise<void>): Promise<void> {
  const harness = await setup();
  try {
    await run(harness);
  } finally {
    harness.manager.shutdown();
  }
}

describe("expert handoff budget isolation", () => {
  it("keeps the single-task completion-turn semantics (A stays at 0 steps)", async () => {
    await withHarness(async (harness) => {
      const gate = deferred();
      const ids: { a?: string } = {};
      harness.state.handlers.push(async (expert) => {
        await gate.promise;
        expert.emitAgentStart();
        expert.emitTurnStart();
        await expert.completeTask(ids.a!, replyFor("A"), "final");
        expert.emitTurnEnd();
        expert.emitAgentEnd();
      });
      ids.a = await harness.dispatch("expert-a", "任务 A：单任务完成", 24);
      gate.resolve();
      await settleTask(harness, ids.a, "replied");

      const task = harness.manager.listTasks(harness.sessionId).find((item) => item.id === ids.a);
      const replied = harness.events.find((event) => event.op === "replied" && event.taskId === ids.a);
      expect(task).toMatchObject({ status: "replied", outcome: "final", steps_used: 0, max_steps: 24 });
      expect(replied?.stepsUsed ?? 0).toBe(0);
      expect(directivesOf(harness)).toEqual({ injected: [], restrictions: [] });
    });
  });

  it("leaves queued B at 0/2 with no premature final instruction or tool restriction when A completes", async () => {
    await withHarness(async (harness) => {
      const gateA = deferred();
      const startedB = deferred();
      const gateB = deferred();
      const ids: { a?: string; b?: string } = {};
      harness.state.handlers.push(async (expert) => {
        await gateA.promise;
        expert.emitAgentStart();
        expert.emitTurnStart();
        await expert.completeTask(ids.a!, replyFor("A"), "final");
        expert.emitTurnEnd();
        expert.emitAgentEnd();
      });
      harness.state.handlers.push(async (expert) => {
        startedB.resolve();
        await gateB.promise;
        expert.emitAgentStart();
        expert.emitTurnStart();
        expert.emitTurnEnd();
        expert.emitAgentEnd();
      });
      ids.a = await harness.dispatch("expert-a", "任务 A：先交回", 24);
      ids.b = await harness.dispatch("expert-a", "任务 B：未开工，预算 2", 2);
      gateA.resolve();
      try {
        await waitFor(
          () => harness.manager.listTasks(harness.sessionId).find((item) => item.id === ids.a)?.status === "replied",
          `${ids.a} replied`,
        );
        await startedB.promise;
        await new Promise((resolve) => setTimeout(resolve, 30));

        const tasks = harness.manager.listTasks(harness.sessionId);
        const a = tasks.find((item) => item.id === ids.a);
        const b = tasks.find((item) => item.id === ids.b);
        expect(a).toMatchObject({ status: "replied", outcome: "final", steps_used: 0 });
        expect(b).toMatchObject({ status: "pending", max_steps: 2 });
        expect(b?.steps_used ?? 0).toBe(0);
        expect(harness.events.some((event) => event.op === "replied" && event.taskId === ids.b)).toBe(false);
        expect(directivesOf(harness)).toEqual({ injected: [], restrictions: [] });
        expect(activeTools(expertOf(harness))).toEqual(fullTools(expertOf(harness)));
      } finally {
        gateB.resolve();
      }
      await waitFor(() => !expertOf(harness).isStreaming, "expert idle after B");
    });
  });

  it("charges B normally once B starts its own work after A's handoff", async () => {
    await withHarness(async (harness) => {
      const gateA = deferred();
      const startedB = deferred();
      const gateB = deferred();
      const ids: { a?: string; b?: string } = {};
      harness.state.handlers.push(async (expert) => {
        await gateA.promise;
        expert.emitAgentStart();
        expert.emitTurnStart();
        await expert.completeTask(ids.a!, replyFor("A"), "final");
        expert.emitTurnEnd();
        expert.emitAgentEnd();
      });
      harness.state.handlers.push(async (expert) => {
        startedB.resolve();
        await gateB.promise;
        expert.emitAgentStart();
        expert.emitTurnStart();
        expert.emitTurnEnd();
        expert.emitAgentEnd();
      });
      ids.a = await harness.dispatch("expert-a", "任务 A：先交回", 24);
      ids.b = await harness.dispatch("expert-a", "任务 B：自行开工", 2);
      gateA.resolve();
      await waitFor(
        () => harness.manager.listTasks(harness.sessionId).find((item) => item.id === ids.a)?.status === "replied",
        `${ids.a} replied`,
      );
      await startedB.promise;
      gateB.resolve();
      await waitFor(
        () => (harness.manager.listTasks(harness.sessionId).find((item) => item.id === ids.b)?.steps_used ?? 0) === 1,
        "B step 1",
      );
      await waitFor(() => !expertOf(harness).isStreaming, "expert idle after B");
      await new Promise((resolve) => setTimeout(resolve, 30));

      const b = harness.manager.listTasks(harness.sessionId).find((item) => item.id === ids.b);
      expect(b).toMatchObject({ status: "pending", steps_used: 1, max_steps: 2 });
    });
  });
});
