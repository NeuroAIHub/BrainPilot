import { describe, expect, it } from "vitest";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { MockAgentSession, MOCK_PARTIAL_TEXT } from "../mock-agent.js";
import type { AgentSessionFactory, SystemTool } from "../types.js";

/**
 * These tests use the real MockAgentSession (the BP_MOCK=1 Pi stand-in) rather
 * than a hand-written fake. The fixture under test is `[[loop-forever:...]]`,
 * which deliberately keeps producing turns after the runtime withdraws its
 * tool — the real-Pi behaviour that made the old wrap-up hang.
 */

interface MockRig {
  manager: SessionManager;
  sessionId: string;
  sessions: Record<string, MockAgentSession>;
}

function factoryCapturing(sessions: Record<string, MockAgentSession>): AgentSessionFactory {
  return async (params) => {
    const session = await mockAgentFactory(params) as MockAgentSession;
    sessions[params.agentName] = session;
    return session;
  };
}

async function setup(): Promise<MockRig> {
  const sessions: Record<string, MockAgentSession> = {};
  const manager = new SessionManager({ persist: false, agentFactory: factoryCapturing(sessions) });
  const session = await manager.createSession();
  return { manager, sessionId: session.id, sessions };
}

async function dispatch(
  rig: MockRig,
  content: string,
  maxSteps: number,
): Promise<void> {
  const args = JSON.stringify({ to: "librarian", content, max_steps: maxSteps });
  await rig.manager.sendMessage(rig.sessionId, `[[tool:dispatch_task ${args}]]`);
}

async function waitFor(predicate: () => boolean, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function taskOf(rig: MockRig) {
  return rig.manager.listTasks(rig.sessionId)[0];
}

function repliedTaskIds(rig: MockRig): string[] {
  const ids: string[] = [];
  rig.manager.subscribe(rig.sessionId, (event) => {
    if (event.type === "CUSTOM" && event.name === "task_state") {
      const value = event.value as { op?: string; task?: { id: string } };
      if (value.op === "replied" && value.task) ids.push(value.task.id);
    }
  });
  return ids;
}

describe("wrap-up hard stop with the real mock Pi loop", () => {
  it("wraps up a running expert at 0 steps without pulling its tools mid-turn, then hard-stops", async () => {
    const rig = await setup();
    try {
      await dispatch(
        rig,
        "do the work [[slow:1.5]] [[loop-forever:20 tool:list_subagent_profiles delay:20]]",
        6,
      );
      await waitFor(() => rig.manager.listAgents(rig.sessionId).some(
        (agent) => agent.name === "librarian" && agent.status === "running",
      ));
      const initial = taskOf(rig)!;
      expect(initial.steps_used ?? 0).toBe(0);

      const wrap = await rig.manager.requestWrapUp(rig.sessionId, "librarian", initial.id);
      expect(wrap).toMatchObject({ wrapped: true, max_steps: 1, steps_used: 0 });

      // Mid-turn the toolset is untouched: any restriction happens only after a
      // turn_end has been observed (turnEnds >= 1).
      const librarian = rig.sessions.librarian!;
      expect(librarian.restrictions.every((entry) => entry.turnEnds >= 1)).toBe(true);
      expect(librarian.restrictions.some((entry) => entry.turnEnds === 0)).toBe(false);

      await waitFor(() => taskOf(rig)?.status === "replied");
      const task = taskOf(rig)!;
      expect(task).toMatchObject({
        status: "replied",
        outcome: "partial",
        partial: true,
        max_steps: 1,
        // The display must not clamp the three over-budget turns.
        steps_used: 4,
      });
      expect(task.reply).toContain("已完成：");
      expect(task.reply).toContain("还差什么：");
      expect(task.reply).toContain("建议下一步：");
      expect(task.reply).toContain("超出步数预算");
      expect(task.reply).toContain("docs/reports/x.md");
      // Exactly one final instruction for this budget generation, even though
      // remaining was already 0 when it was injected.
      expect(librarian.history.filter((text) => text.includes("step-budget-final"))).toHaveLength(1);
      expect(librarian.abortCount).toBe(1);
    } finally {
      rig.manager.shutdown();
    }
  });

  it("hard-stops a budget-exhausted expert that keeps calling withdrawn tools", async () => {
    const rig = await setup();
    const replied = repliedTaskIds(rig);
    try {
      await dispatch(
        rig,
        "do the work [[loop-forever:20 tool:list_subagent_profiles delay:10]]",
        2,
      );
      await waitFor(() => taskOf(rig)?.status === "replied");
      const task = taskOf(rig)!;
      expect(task).toMatchObject({
        status: "replied",
        outcome: "partial",
        partial: true,
        max_steps: 2,
        steps_used: 4,
      });
      expect(task.reply).toContain("超出步数预算");
      expect(task.reply).toContain("docs/reports/x.md");
      const librarian = rig.sessions.librarian!;
      expect(librarian.abortCount).toBe(1);
      expect(librarian.history.filter((text) => text.includes("step-budget-final"))).toHaveLength(1);
      expect(replied.filter((id) => id === task.id)).toHaveLength(1);
      // A late complete_task cannot overwrite the fallback: the ledger rejects
      // the second terminal write and no extra replied edge is emitted.
      const completeTool = (librarian as unknown as {
        toolMap: Map<string, SystemTool>;
      }).toolMap.get("complete_task")!;
      const late = await completeTool.execute({
        task_id: task.id,
        outcome: "partial",
        reply: "迟到的 second write",
      });
      expect(late.isError).toBe(true);
      expect(taskOf(rig)!.reply).toBe(task.reply);
      expect(replied.filter((id) => id === task.id)).toHaveLength(1);
      // The budget abort is not a delivery failure: the agent must stay
      // available, not paused like a user Stop.
      expect(rig.manager.listAgents(rig.sessionId).find(
        (agent) => agent.name === "librarian",
      )?.status).not.toBe("stopped");
    } finally {
      rig.manager.shutdown();
    }
  });

  it("keeps the normal path: complete_task(partial) on the final step is not overwritten", async () => {
    const rig = await setup();
    try {
      await dispatch(
        rig,
        "do the work [[loop-forever:20 tool:list_subagent_profiles complete:partial delay:10]]",
        2,
      );
      await waitFor(() => taskOf(rig)?.status === "replied");
      const task = taskOf(rig)!;
      expect(task).toMatchObject({
        status: "replied",
        outcome: "partial",
        partial: true,
        max_steps: 2,
        steps_used: 2,
      });
      expect(task.reply).toBe(MOCK_PARTIAL_TEXT);
      expect(task.reply).not.toContain("超出步数预算");
      const librarian = rig.sessions.librarian!;
      expect(librarian.abortCount).toBe(0);
      expect(librarian.history.filter((text) => text.includes("step-budget-final"))).toHaveLength(1);
    } finally {
      rig.manager.shutdown();
    }
  });

  it("writes the fallback at most once when complete_task races the hard-stop abort", async () => {
    const rig = await setup();
    const replied = repliedTaskIds(rig);
    try {
      await dispatch(
        rig,
        "do the work [[loop-forever:20 tool:list_subagent_profiles delay:10]]",
        2,
      );
      await waitFor(() => taskOf(rig) !== undefined);
      const taskId = taskOf(rig)!.id;
      const librarian = rig.sessions.librarian!;
      const completeTool = (librarian as unknown as {
        toolMap: Map<string, SystemTool>;
      }).toolMap.get("complete_task")!;
      const originalAbort = librarian.abort.bind(librarian);
      const raceReply = [
        "已完成：竞态下交回的已有结果",
        "还差什么：剩余核验",
        "建议下一步：续做",
      ].join("\n");
      // Race the terminal write into the hard-stop boundary: complete_task runs
      // before the run settles, then the fallback sees an already-replied task.
      librarian.abort = async () => {
        await completeTool.execute({ task_id: taskId, outcome: "partial", reply: raceReply });
        await originalAbort();
      };

      await waitFor(() => taskOf(rig)?.status === "replied");
      const task = taskOf(rig)!;
      expect(task.reply).toBe(raceReply);
      expect(task.outcome).toBe("partial");
      expect(replied.filter((id) => id === taskId)).toHaveLength(1);
      expect(rig.sessions.librarian!.abortCount).toBe(1);
    } finally {
      rig.manager.shutdown();
    }
  });

  it("delivers a partial to the principal before any re-dispatch", async () => {
    const rig = await setup();
    const principalText: string[] = [];
    try {
      rig.manager.subscribe(rig.sessionId, (event) => {
        if (event.type === "TEXT_MESSAGE_CONTENT" && event.agent_name === "principal") {
          principalText.push(String(event.delta ?? ""));
        }
      });
      await dispatch(
        rig,
        "do the work [[loop-forever:20 tool:list_subagent_profiles complete:partial delay:10]]",
        2,
      );
      await waitFor(() => {
        const task = taskOf(rig);
        return task?.status === "replied" && principalText.join("").includes("先交付");
      });
      const task = taskOf(rig)!;
      expect(task.outcome).toBe("partial");
      // The principal's task event carried the partial marker, and the mock PI
      // delivered a user-facing message first.
      const principalHistory = rig.sessions.principal!.history.join("\n");
      expect(principalHistory).toContain('outcome="partial"');
      expect(principalText.join("")).toContain("先交付当前结果");
      // No silent replacement task was dispatched.
      expect(rig.manager.listTasks(rig.sessionId)).toHaveLength(1);
    } finally {
      rig.manager.shutdown();
    }
  });

  it("labels a blocked reply caused by the wrap-up as a budget pseudo-block", async () => {
    const rig = await setup();
    try {
      await dispatch(
        rig,
        "do the work [[loop-forever:20 tool:list_subagent_profiles complete:blocked delay:10]]",
        2,
      );
      await waitFor(() => taskOf(rig)?.status === "replied");
      const task = taskOf(rig)!;
      expect(task).toMatchObject({ status: "replied", outcome: "blocked", pseudo_blocked: true });
      const principalHistory = rig.sessions.principal!.history.join("\n");
      expect(principalHistory).toContain('pseudo_blocked="true"');
      expect(principalHistory).toContain("[budget-wrap-up]");
      expect(principalHistory).toContain("not an environment failure");
    } finally {
      rig.manager.shutdown();
    }
  });
});
