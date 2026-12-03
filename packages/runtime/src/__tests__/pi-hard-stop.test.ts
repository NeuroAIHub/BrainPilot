import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DefaultResourceLoader,
  SettingsManager,
  SessionManager as PiSessionManager,
  createAgentSession,
  defineTool,
  type CreateAgentSessionResult,
  type ToolDefinition,
} from "@brainpilot/pi-sdk";
import { SessionManager } from "../session-manager.js";
import { MockAgentSession } from "../mock-agent.js";
import { mockAgentFactory } from "../agent-factory.js";
import type { AgentSessionFactory, IAgentSession } from "../types.js";

/**
 * Real-Pi turn-loop test with a scripted provider.
 *
 * `CreateAgentSessionOptions` has no `streamFn`, but the underlying
 * `AgentSession.agent.streamFunction` is public (agent-session.d.ts:115,223 and
 * pi-agent-core's agent.d.ts:48). We replace it with a deterministic assistant
 * stream, so the real Pi loop still performs turn boundaries, tool withdrawal,
 * tool-result errors, and abort accounting without any network or model quota.
 */

interface FakeTurn {
  index: number;
  startedAt: number;
  endedAt: number;
}

const TURN_END: number[] = [];
const TURN_START: number[] = [];
const ABORT_AT: number[] = [];
const ACTIVE_TOOL_SNAPSHOTS: string[][] = [];
const FINAL_PROMPTS: string[] = [];

let root: string;

function assistantMessage(turn: number, text: string) {
  return {
    role: "assistant" as const,
    content: [
      { type: "text" as const, text },
      {
        type: "toolCall" as const,
        id: `call_${turn}`,
        name: "search",
        arguments: { q: `theta ${turn}` },
      },
    ],
    api: "fake" as const,
    provider: "fake" as never,
    model: "fake",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "toolUse" as const,
    timestamp: Date.now(),
  };
}

/** Minimal AsyncIterable implementing the two methods the Pi loop consumes. */
function scriptedStream(turn: number, text: string) {
  const message = assistantMessage(turn, text);
  return {
    async *[Symbol.asyncIterator]() {
      // A small real delay keeps the per-turn timestamps distinguishable.
      await new Promise((resolve) => setTimeout(resolve, 5));
      yield { type: "start" as const, partial: message };
      yield { type: "done" as const, reason: "toolUse" as const, message };
    },
    async result() {
      return message;
    },
  };
}

function adaptTestTool(tool: { name: string; description: string; parameters: Record<string, unknown>; execute: (p: Record<string, unknown>) => Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> }): ToolDefinition {
  return defineTool({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    execute: async (_id: string, params: Record<string, unknown>) => {
      const res = await tool.execute(params ?? {});
      if (res.isError) throw new Error(res.content.map((part) => part.text).join("\n"));
      return { content: res.content, details: {} };
    },
  }) as unknown as ToolDefinition;
}

const fakeModel = {
  id: "fake-model",
  name: "fake-model",
  api: "fake",
  provider: "fake",
  baseUrl: "http://fake.invalid",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 1_000_000,
  maxTokens: 4096,
};

describe("real Pi turn loop hard stop", () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "bp-pi-hardstop-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("keeps emitting turn_end after tool withdrawal and aborts on the third overrun turn", async () => {
    let turn = 0;
    const makeRealAgent = async (params: Parameters<AgentSessionFactory>[0]): Promise<IAgentSession> => {
      const agentDir = join(root, `agent-${params.agentName}`);
      const cwd = params.cwd;
      const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: true });
      const resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager,
        noSkills: true,
        noExtensions: true,
        noContextFiles: true,
      });
      await resourceLoader.reload();
      const customTools = [
        ...params.systemTools.map(adaptTestTool),
        adaptTestTool({
          name: "search",
          description: "scripted literature search",
          parameters: { type: "object", properties: { q: { type: "string" } } },
          execute: async () => ({ content: [{ type: "text" as const, text: "3 candidates" }] }),
        }),
      ];
      let created: CreateAgentSessionResult;
      try {
        created = await createAgentSession({
        cwd,
        tools: [...params.allowedToolNames, "search"],
        customTools,
        resourceLoader,
        settingsManager,
        sessionManager: PiSessionManager.inMemory(),
        model: fakeModel as never,
          thinkingLevel: "off",
        });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("[pi-hard-stop:create-failed]", err);
        throw err;
      }
      const session = created.session;
      // The scripted stream never touches the network; Pi still resolves auth
      // before invoking it, so provide a deterministic fake key.
      session.agent.getApiKey = async () => "fake-key";
      // Pi's prompt preflight asks the ModelRuntime for configured auth before
      // it invokes the stream function. The scripted stream needs no network,
      // so answer that preflight deterministically.
      (session as unknown as { _modelRuntime: unknown })._modelRuntime = {
        hasConfiguredAuth: () => true,
        checkAuth: async () => ({ env: {} }),
        isUsingOAuth: () => false,
      };
      // Scripted provider: every turn calls the same search tool. After the
      // host withdraws it, real Pi reports "Tool search not found" and still
      // completes another turn — the exact loop the host must abort.
      session.agent.streamFunction = ((_model: unknown, _context: unknown, options?: { signal?: AbortSignal }) => {
        if (options?.signal?.aborted) {
          const message = {
            role: "assistant" as const,
            content: [],
            api: "fake" as const,
            provider: "fake" as never,
            model: "fake",
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "aborted" as const,
            timestamp: Date.now(),
          };
          return {
            async *[Symbol.asyncIterator]() {
              yield { type: "start" as const, partial: message };
              yield { type: "error" as const, error: message };
            },
            async result() { return message; },
          } as never;
        }
        turn += 1;
        TURN_START.push(Date.now());
        return scriptedStream(turn, `已完成候选检索第 ${turn} 轮，共 3 条。`) as never;
      }) as never;
      const subscribed = session as unknown as IAgentSession;
      subscribed.subscribe?.((event) => {
        if (event.type === "turn_end") TURN_END.push(Date.now());
      });
      const originalPrompt = session.prompt.bind(session);
      (session as unknown as { prompt: typeof session.prompt }).prompt = async (text, opts) => {
        if (text.includes("step-budget-final")) FINAL_PROMPTS.push(text);
        try {
          return await originalPrompt(text, opts);
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error("[pi-hard-stop:prompt-failed]", err);
          throw err;
        }
      };
      const originalSetActive = session.setActiveToolsByName.bind(session);
      (session as unknown as { setActiveToolsByName: typeof session.setActiveToolsByName }).setActiveToolsByName = (names: string[]) => {
        ACTIVE_TOOL_SNAPSHOTS.push([...names]);
        return originalSetActive(names);
      };
      const originalAbort = session.abort.bind(session);
      (session as unknown as { abort: typeof session.abort }).abort = async () => {
        ABORT_AT.push(Date.now());
        return originalAbort();
      };
      return session as unknown as IAgentSession;
    };

    const factory: AgentSessionFactory = async (params) => {
      if (params.agentName === "principal") return mockAgentFactory(params) as Promise<MockAgentSession>;
      return makeRealAgent(params);
    };

    const manager = new SessionManager({
      persist: false,
      dataRoot: join(root, "data"),
      agentFactory: factory,
    });
    const session = await manager.createSession();
    const replied: Array<{ id: string; outcome?: string }> = [];
    manager.subscribe(session.id, (event) => {
      if (event.type === "RUN_ERROR" || event.type === "RUN_FINISHED") {
        // eslint-disable-next-line no-console
        console.info("[pi-hard-stop:event]", event.type, JSON.stringify(event));
      }
      if (event.type === "CUSTOM" && event.name === "task_state") {
        const value = event.value as { op?: string; task?: { id: string; outcome?: string } };
        if (value.op === "replied" && value.task) replied.push({ id: value.task.id, outcome: value.task.outcome });
      }
    });
    try {
      await manager.sendMessage(
        session.id,
        `[[tool:dispatch_task {"to":"librarian","content":"find papers","max_steps":1}]]`,
      );
      const start = Date.now();
      while (manager.listTasks(session.id)[0]?.status !== "replied") {
        if (Date.now() - start > 10_000) {
          throw new Error("task did not settle: " + JSON.stringify({
            tasks: manager.listTasks(session.id).map((item) => ({ id: item.id, status: item.status, steps: item.steps_used, outcome: item.outcome })),
            agents: manager.listAgents(session.id).map((agent) => ({ name: agent.name, status: agent.status, error: agent.lastError })),
            turns: TURN_START.length,
            turnEnds: TURN_END.length,
            aborts: ABORT_AT.length,
          }));
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const task = manager.listTasks(session.id)[0]!;

      // Turn boundaries: initial turn + 3 overruns past the final instruction,
      // then one aborted turn_end while Pi settles the abort.
      expect(TURN_END.length).toBeGreaterThanOrEqual(4);
      // The final instruction was injected exactly once.
      expect(FINAL_PROMPTS).toHaveLength(1);
      expect(FINAL_PROMPTS[0]).toContain("step-budget-final");
      // The host withdrew search but kept the final file-writing tools. This is
      // the exact active set Pi received on the last turn.
      expect(ACTIVE_TOOL_SNAPSHOTS).toContainEqual(["complete_task", "write", "edit"]);
      expect(ACTIVE_TOOL_SNAPSHOTS.at(-1)).not.toContain("search");
      // One abort, after the third overrun turn.
      expect(ABORT_AT).toHaveLength(1);
      expect(ABORT_AT[0]! - TURN_END[3]!).toBeGreaterThanOrEqual(0);
      expect(ABORT_AT[0]! - TURN_END[3]!).toBeLessThan(1000);
      // The abort lands on the 4th turn_end; the 5th (if present) is the
      // aborted turn settling, not another model turn.
      if (TURN_END[4] !== undefined) expect(ABORT_AT[0]!).toBeLessThanOrEqual(TURN_END[4]!);

      // Fallback partial written once, and it is the only replied edge.
      expect(replied).toHaveLength(1);
      expect(replied[0]).toMatchObject({ id: task.id, outcome: "partial" });
      expect(task).toMatchObject({ status: "replied", outcome: "partial", partial: true });
      expect(task.steps_used).toBeGreaterThan(1);
      expect(task.reply).toContain("已完成：");
      expect(task.reply).toContain("还差什么：");
      expect(task.reply).toContain("建议下一步：");
      expect(task.reply).toContain("超出步数预算");

      // The timestamps are the acceptance evidence requested for rc.4.
      // eslint-disable-next-line no-console
      console.info("[pi-hard-stop] turn_end_ms=" + JSON.stringify(TURN_END)
        + " abort_ms=" + JSON.stringify(ABORT_AT)
        + " turn_end_to_abort_ms=" + (ABORT_AT[0]! - TURN_END[3]!));
    } finally {
      manager.shutdown();
    }
  }, 20_000);
});
