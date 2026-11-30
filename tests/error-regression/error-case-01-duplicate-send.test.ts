/**
 * Error case 01 — duplicate send while a run is streaming.
 *
 * Production saw 181 × "Agent is already processing": a second prompt during
 * an in-flight turn must become a follow-up on the SAME run, and the composer
 * must show a queue notice instead of a red failure card.
 */
import { describe, expect, it } from "vitest";
import { SessionManager } from "../../packages/runtime/src/session-manager.js";
import type {
  AgentSessionFactory,
  IAgentSession,
  PiAgentEvent,
  PromptOptions,
  SystemTool,
} from "../../packages/runtime/src/types.js";
import { messages } from "../../packages/web/src/i18n/messages";

function gatedFactory(observe: { prompts: string[]; followUps: string[] }): AgentSessionFactory {
  return async ({ sessionId }: { sessionId: string; agentName: string; systemTools: SystemTool[] }) => {
    const listeners = new Set<(event: PiAgentEvent) => void>();
    let streaming = false;
    const queued: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const emit = (event: PiAgentEvent) => {
      for (const listener of listeners) listener(event);
    };
    const session: IAgentSession = {
      sessionId,
      get isStreaming() { return streaming; },
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      async prompt(text: string, opts?: PromptOptions) {
        if (streaming) {
          if (opts?.streamingBehavior) {
            observe.followUps.push(text);
            queued.push(text);
            return;
          }
          throw new Error("Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.");
        }
        observe.prompts.push(text);
        streaming = true;
        emit({ type: "agent_start" });
        emit({ type: "turn_start" });
        emit({ type: "message_start", message: { role: "assistant", content: [] } });
        await gate;
        emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "ok" }] } });
        emit({ type: "turn_end" });
        for (const followUp of queued) {
          emit({ type: "message_start", message: { role: "user", content: [{ type: "text", text: followUp }] } });
          emit({ type: "message_end", message: { role: "user", content: [{ type: "text", text: followUp }] } });
        }
        emit({ type: "agent_end", messages: [], willRetry: false });
        streaming = false;
      },
      async abort() { streaming = false; release(); },
      dispose() {},
    };
    // The test releases the gate after the second send.
    releases.set(sessionId, release);
    return session;
  };
}
const releases = new Map<string, () => void>();

async function waitFor(pred: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("error-case-01 duplicate send", () => {
  it("queues the second message on the same run and shows a queue notice, not an error", async () => {
    const observe = { prompts: [] as string[], followUps: [] as string[] };
    const manager = new SessionManager({ persist: false, agentFactory: gatedFactory(observe) });
    const session = await manager.createSession();
    const events: Array<{ type: string; level?: string; message?: string }> = [];
    manager.subscribe(session.id, (event) => events.push(event as never));

    const first = await manager.sendMessage(session.id, "first");
    expect(first.accepted).toBe(true);
    await waitFor(() => observe.prompts.length === 1);

    const second = await manager.sendMessage(session.id, "second");
    expect(second).toMatchObject({ accepted: true, queued: true, runId: first.runId });
    await waitFor(() => observe.followUps.length === 1);
    expect(observe.prompts).toEqual(["first"]);
    expect(observe.followUps).toEqual(["second"]);

    // Exactly one run started; the queued prompt did not open a second run.
    expect(events.filter((event) => event.type === "RUN_STARTED")).toHaveLength(1);
    // No red failure card for normal queueing.
    expect(events.filter((event) => event.type === "system_message" && (event.level === "error" || event.level === "fatal"))).toHaveLength(0);

    const label = messages["zh-CN"]["chat.queue.label"] ?? "";
    expect(label).toContain("排队中");
    expect(label).toMatch(/本轮|稍候|正在处理/);

    releases.get(session.id)?.();
  });
});
