import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createAgentSession, DefaultResourceLoader, ModelRuntime,
  SessionManager as PiSessionManager, SettingsManager,
} from "@brainpilot/pi-sdk";
import type { AgUiEvent, SendMessageResponse, SessionStateSnapshot } from "@brainpilot/protocol";
import { resolveSessionModel } from "../pi-provider.js";
import { RealAgentSession } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";
import { createServer } from "../server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const normal = (uuid: string, content = "same") => ({
  type: "user_message", session_id: "s", content, data: { uuid, timestamp: "now" },
});
const adjustment = (uuid: string, run_id: string, text = "same") => ({
  type: "adjust_task", session_id: "s", run_id, adjustment: text, data: { uuid },
});

async function fixture(persist = false) {
  const root = await mkdtemp(join(tmpdir(), "bp-queued-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const agentDir = join(root, "agent");
  const { model, modelRuntime } = await resolveSessionModel({ ModelRuntime }, agentDir, {
    providerId: "local-fixture", baseUrl: "https://unused.invalid", api: "anthropic-messages",
    apiKey: "test-only", modelId: "fixture", contextWindow: 200_000, maxTokens: 4_096,
  });
  const settingsManager = SettingsManager.create(root, agentDir, { projectTrusted: true });
  const resourceLoader = new DefaultResourceLoader({
    cwd: root, agentDir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true,
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: root, tools: [], resourceLoader, settingsManager, sessionManager: PiSessionManager.inMemory(root),
    model: model as never, modelRuntime: modelRuntime as never,
  });
  const first = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  session.agent.streamFunction = ((_: unknown, context: { messages: unknown[] }) => {
    requests.push(JSON.stringify(context.messages));
    const message = {
      role: "assistant", content: [{ type: "text", text: "OK" }],
      api: "anthropic-messages", provider: "local-fixture", model: "fixture",
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop", timestamp: Date.now(),
    };
    return {
      result: async () => message,
      async *[Symbol.asyncIterator]() {
        first.resolve();
        await release.promise;
        yield { type: "done", message };
      },
    };
  }) as never;
  const manager = new SessionManager({
    dataRoot: root, persist, agentFactory: async () => new RealAgentSession(session as never, new Map()),
  });
  await manager.createSession({ id: "s" });
  cleanups.push(async () => { release.resolve(); await manager.shutdownAndSave(); });
  const events: AgUiEvent[] = [];
  manager.subscribe("s", (event) => events.push(event));
  const { app } = createServer({ manager, dataRoot: root });
  const post = async (body: unknown) => {
    const res = await app.request("/sessions/s/messages", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json() as Partial<SendMessageResponse>;
    return { ...data, status: res.status };
  };
  const state = async () => {
    const snapshot = await (await app.request("/sessions/s/state")).json() as SessionStateSnapshot;
    return snapshot.runState;
  };
  const users = () => events.flatMap((event) =>
    event.type === "TEXT_MESSAGE_CHUNK" && event.role === "user" ? [event.message_id] : []);
  const { runId } = await post(normal("one", "initial"));
  if (!runId) throw new Error("missing initial run ID");
  await first.promise;
  return { root, session, release, requests, manager, post, state, users, runId, events };
}

describe("real Pi 1.7 with a local gated provider", () => {
  it("uses the live run, correlates equal inputs by UUID and exposes consumption in Pi priority order", async () => {
    const { release, requests, state, events, post, users, runId } = await fixture(true);
    const active = { active: true, runId, canAdjust: true };
    expect(await state()).toEqual(active);
    expect(events).toContainEqual(expect.objectContaining({ type: "CUSTOM", name: "session_state",
      value: expect.objectContaining({ runState: active }) }));
    expect(await post(normal("f"))).toMatchObject({ status: 200, delivery: "followUp", queued: true, runId });
    const steer = adjustment("a", runId);
    const replies = await Promise.all([post(steer), post(steer)]);
    expect(replies.filter((ack) => ack.duplicate)).toHaveLength(1);
    for (const ack of replies) expect(ack).toMatchObject({ status: 200, accepted: true, delivery: "steer", queued: true, runId });
    expect(await post(steer)).toMatchObject({ duplicate: true, delivery: "steer" });
    expect(await post(normal("a"))).toMatchObject({ status: 409, reason: "message_id_conflict" });
    expect(await post({ ...steer, run_id: "r2" })).toMatchObject({ status: 409, reason: "message_id_conflict" });
    expect(users()).toEqual(["one"]);
    expect(requests).toHaveLength(1);
    release.resolve();
    await vi.waitFor(async () => expect((await state()).active).toBe(false));
    expect(users()).toEqual(["one", "a", "f"]);
    expect(requests).toHaveLength(3);
    expect(await post(steer)).toMatchObject({ status: 409, reason: "message_delivery_unknown" });
    expect(await post(adjustment("new", runId))).toMatchObject({ status: 409, reason: "task_changed" });
    expect(requests).toHaveLength(3);
  });

  it("rejects a different run, mixed payload, wrong session and any adjustment while ask_user is pending", async () => {
    const { post, users, runId, state, manager, events } = await fixture();
    const steer = adjustment("a", runId);
    expect((await post({ ...steer, content: "fallback" })).status).toBe(400);
    expect(await post({ ...steer, session_id: "other" })).toMatchObject({ status: 409, reason: "task_changed" });
    expect(await post({ ...steer, run_id: "other" })).toMatchObject({ status: 409, reason: "task_changed" });
    const internal = manager as any;
    const pending = internal.requestUserInput(internal.sessions.get("s"), "principal", runId,
      { question: "A?", allow_free_text: true });
    await vi.waitFor(() => expect(events.some((e) => e.type === "user_input_request")).toBe(true));
    expect((await state()).canAdjust).toBe(false);
    expect(await post(steer)).toMatchObject({ status: 409, reason: "task_changed" });
    expect(users()).toEqual(["one"]);
    const question = events.find((e) => e.type === "user_input_request")!;
    expect(await post({ type: "user_input_response", session_id: "s", request_id: question.request_id, answer: "A" }))
      .toEqual({ status: 200 });
    expect(await pending).toBe("A");
    expect((await state()).canAdjust).toBe(true);
  });

  it("fences Stop, invalidates queued acknowledgements and keeps stopped inputs out of the next run", async () => {
    const { release, manager, requests, state, events, post, users, runId } = await fixture();
    const steer = adjustment("a", runId, "never-forward");
    expect((await post(steer)).queued).toBe(true);
    expect((await post(normal("f", "never-prompt"))).queued).toBe(true);
    const stop = manager.interrupt("s");
    expect((await state()).canAdjust).toBe(false);
    expect(await post(adjustment("late", runId))).toMatchObject({ status: 409, reason: "task_changed" });
    release.resolve();
    await stop;
    expect(events.filter((e) => e.type === "CUSTOM" && e.name === "message_delivery")).toHaveLength(2);
    expect(await post(steer)).toMatchObject({ status: 409, reason: "message_delivery_unknown" });
    expect(await post(normal("f", "never-prompt"))).toMatchObject({ status: 409, reason: "message_delivery_unknown" });
    expect((await post(normal("new", "continue"))).accepted).toBe(true);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).not.toContain("never-");
    expect(users()).toEqual(["one", "new"]);
  });

  it.each([false, true])("awaits real admission and permits a manual retry after refusal (persist=%s)", async (persist) => {
    const { session, post, users, events, state, release, requests } = await fixture(persist);
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const queue = vi.spyOn(session, "followUp").mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      throw new Error("input refused");
    });
    const body = normal("retry");
    let settled = false;
    const response = post(body).finally(() => { settled = true; });
    await entered.promise;
    await new Promise((done) => setTimeout(done, 10));
    expect(settled).toBe(false);
    gate.resolve();
    expect(await response).toMatchObject({ status: 409, accepted: false, reason: "queue_rejected" });
    expect(events.some((event) => event.type === "RUN_ERROR")).toBe(false);
    expect(users()).toEqual(["one"]);
    expect((await state()).canAdjust).toBe(true);
    expect(await post(body)).toMatchObject({ status: 200, queued: true });
    expect(await post(body)).toMatchObject({ duplicate: true, queued: true });
    expect(queue).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(1);
    release.resolve();
    await vi.waitFor(() => expect(users()).toEqual(["one", "retry"]));
  });

  it.each([false, true])("blocks automatic re-execution of handled input (persist=%s)", async (persist) => {
    const { session, post, users, runId } = await fixture(persist);
    const queue = vi.spyOn(session, "steer").mockResolvedValueOnce("handled");
    const body = adjustment("handled", runId);
    for (let i = 0; i < 2; i++) {
      expect(await post(body)).toMatchObject({ status: 409, accepted: false, reason: "message_delivery_unknown" });
    }
    expect(await post({ ...body, adjustment: "different" })).toMatchObject({ status: 409, reason: "message_id_conflict" });
    expect(queue).toHaveBeenCalledTimes(1);
    expect(users()).toEqual(["one"]);
    expect(session.pendingMessageCount).toBe(0);
  });

  it.each(["steer", "followUp"])("fences %s admission if the run finishes during an asynchronous input hook", async (delivery) => {
    const { session, post, users, state, release, requests, runId } = await fixture();
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const sdk = session as unknown as { _runInputHandlers(text: string): Promise<{ text: string }> };
    vi.spyOn(sdk, "_runInputHandlers").mockImplementationOnce(async (text) => {
      entered.resolve();
      await finish.promise;
      return { text };
    });
    const pending = post(delivery === "steer" ? adjustment("late", runId, "never-queue") : normal("late", "never-queue"));
    await entered.promise;
    release.resolve();
    await vi.waitFor(async () => expect((await state()).active).toBe(false));
    finish.resolve();
    expect(await pending).toMatchObject({ status: 409, accepted: false, reason: "task_changed" });
    expect(session.pendingMessageCount).toBe(0);
    expect((await post(normal("new", "start again"))).accepted).toBe(true);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).not.toContain("never-queue");
    expect(users()).toEqual(["one", "new"]);
  });

  it("preserves uncertainty and UUID conflicts after a runtime restart without waking a new agent", async () => {
    const { root, runId, post, release } = await fixture(true);
    const body = adjustment("restart", runId);
    expect(await post(body)).toMatchObject({ accepted: true, queued: true });
    release.resolve();
    await cleanups.pop()!();
    const factory = vi.fn(async () => { throw new Error("unexpected prompt after restore"); });
    const manager = new SessionManager({ dataRoot: root, persist: true, agentFactory: factory });
    cleanups.push(async () => manager.shutdownAndSave());
    await manager.restoreFromDisk();
    expect(await manager.adjustTask("s", { ...body, type: "adjust_task" }))
      .toEqual({ accepted: false, reason: "message_delivery_unknown" });
    expect(await manager.adjustTask("s", { ...body, type: "adjust_task", adjustment: "different" }))
      .toEqual({ accepted: false, reason: "message_id_conflict" });
    expect(factory).not.toHaveBeenCalled();
  });

  it("keeps the original UUID and text even when Pi transforms a queued input", async () => {
    const { session, post, release, requests, events, users } = await fixture();
    const sdk = session as unknown as { _runInputHandlers(text: string): Promise<{ text: string }> };
    vi.spyOn(sdk, "_runInputHandlers").mockResolvedValueOnce({ text: "expanded" });
    expect((await post(normal("input", "original"))).queued).toBe(true);
    release.resolve();
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toContain("expanded");
    expect(users()).toEqual(["one", "input"]);
    expect(events).toContainEqual(expect.objectContaining({ type: "TEXT_MESSAGE_CHUNK",
      message_id: "input", role: "user", delta: "original" }));
  });
});
