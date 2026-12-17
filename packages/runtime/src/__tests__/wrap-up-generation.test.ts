import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { createServer } from "../server.js";
import { SessionManager } from "../session-manager.js";
import { StepBudgetTracker } from "../step-budget.js";
import { TaskLedger } from "../task-ledger.js";

let root: string;
let manager: SessionManager;
let id: string;
let app: ReturnType<typeof createServer>["app"];
let ledger: TaskLedger;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bp-wrap-generation-"));
  manager = new SessionManager({ persist: false, dataRoot: root, agentFactory: mockAgentFactory, maxConcurrentAgents: 1 });
  app = createServer({ manager, dataRoot: root }).app;
  id = (await manager.createSession()).id;
  // Queue exact ledger transitions without scheduling a model or an expert run.
  ledger = manager["sessions"].get(id)!.taskLedger;
});

afterEach(async () => {
  manager.shutdown();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const assign = () => ledger.dispatch("principal", "librarian", "fixture", { maxSteps: 12 });
const idle = async () => vi.spyOn(await manager.ensureAgent(id, "librarian"), "promptWrapUp").mockResolvedValue();
async function post(body: unknown, agent = "librarian", session = id) {
  const res = await app.request(`/sessions/${session}/agents/${agent}/wrap-up`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe("Early delivery for a specific task generation", () => {
  it.each(["{", { task_id: "" }, { task_id: null }, { taskId: "typo" }, { resume_count: 1 },
    { task_id: "task_000001", resume_count: -1 }, { task_id: "task_000001", resume_count: 0.5 }])(
    "rejects invalid input instead of replacing it with an implicit target: %j", async (body) => {
      const task = await assign();
      expect((await post(body)).status).toBe(400);
      expect(ledger.get(task.id)?.wrap_up_requested).toBeUndefined();
    },
  );

  it("keeps the legacy default but allows only one live target per expert", async () => {
    const call = await idle();
    const first = await assign();
    const next = await assign();
    const other = (await manager.createSession()).id;
    const body = { task_id: first.id };
    expect(await post(body, "writer")).toMatchObject({ status: 409, body: { reason: "not_running" } });
    expect(await post(body, "librarian", other)).toMatchObject({ status: 409, body: { reason: "no_pending_task" } });
    expect(await post({ task_id: next.id })).toMatchObject({ status: 409, body: { reason: "not_running" } });
    expect(await post({})).toMatchObject({ status: 200, body: { wrapped: true, task_id: first.id } });
    await ledger.complete(first.id, "librarian", "fixture");
    expect(await post(body)).toMatchObject({ status: 409, body: { wrapped: false, reason: "already_completed" } });
    expect(ledger.get(next.id)?.wrap_up_requested).toBeUndefined();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("serializes simultaneous requests, replay and reconnect without repeating the handoff", async () => {
    const call = await idle();
    const task = await assign();
    const body = { task_id: task.id, resume_count: 0 };
    const updates: string[] = [];
    manager.subscribe(id, (event) => {
      if (event.type === "CUSTOM" && event.name === "task_state" && (event.value as { op: string }).op === "updated") {
        updates.push(event.name);
      }
    });
    const results = await Promise.all([post(body), post(body), post({ task_id: task.id })]);
    for (const result of results) expect(result).toMatchObject({ status: 200, body: { wrapped: true, task_id: task.id } });
    const snapshot = manager.recentEvents(id).findLast((e) => e.type === "CUSTOM" && e.name === "task_state");
    expect(snapshot).toMatchObject({ value: { op: "snapshot", tasks: [{ id: task.id, wrap_up_requested: true }] } });
    expect((await post(body)).status).toBe(200);
    expect(call).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
  });

  it("rejects an old request across interruption and an in-place resume", async () => {
    const call = await idle();
    const task = await assign();
    const body = { task_id: task.id, resume_count: 0 };
    await ledger.markInterrupted(["librarian"]);
    expect(await post(body)).toMatchObject({ status: 409, body: { reason: "not_running" } });
    await ledger.resume(task.id, "principal", { additionalSteps: 6 });
    expect(await post(body)).toMatchObject({ status: 409, body: { reason: "not_running" } });
    expect(call).not.toHaveBeenCalled();
    expect(await post({ ...body, resume_count: 1 })).toMatchObject({ status: 200, body: { wrapped: true } });
    expect(manager.recentEvents(id).at(-1)).toMatchObject({
      value: { op: "snapshot", tasks: [{ id: task.id, resume_count: 1, wrap_up_requested: true }] },
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("does not deliver an idle prompt to a later generation while waiting for a slot", async () => {
    const call = await idle();
    const task = await assign();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const hold = manager["withProviderSlot"](id, async () => { entered(); await gate; });
    await ready;
    try {
      expect((await post({ task_id: task.id, resume_count: 0 })).status).toBe(200);
      await ledger.complete(task.id, "librarian", "fixture", { outcome: "partial" });
      await ledger.resume(task.id, "principal", { additionalSteps: 6 });
    } finally {
      release();
      await hold;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(call).not.toHaveBeenCalled();
    expect(ledger.get(task.id)?.wrap_up_requested).toBeUndefined();
  });

  it("does not reuse a previous generation's final-step latch at the same limit", async () => {
    const tracker = new StepBudgetTracker(ledger);
    const task = await assign();
    tracker.ensure(task);
    const original = await ledger.requestWrapUp(task.id);
    tracker.requestWrapUp(original, { finalPrompted: true });
    await ledger.markInterrupted(["librarian"]);
    const resumed = await ledger.resume(task.id, "principal", { additionalSteps: 6 });
    if (!resumed.resumed) throw new Error("expected a new task generation");
    tracker.ensure(resumed.task);
    const next = await ledger.requestWrapUp(task.id);
    expect(next.max_steps).toBe(original.max_steps);
    tracker.requestWrapUp(next);
    expect(tracker.noteTurnEnd("librarian")?.followUp).toBeDefined();
    tracker.ensure(original);
    expect(tracker.noteTurnEnd("librarian")?.followUp).toBeUndefined();
  });

  it("checks the generation inside the serialized ledger mutation", async () => {
    const task = await assign();
    const complete = ledger.complete(task.id, "librarian", "fixture", { outcome: "partial" });
    const resume = ledger.resume(task.id, "principal", { additionalSteps: 4 });
    const wrap = manager.requestWrapUp(id, "librarian", task.id);
    await Promise.all([complete, resume]);
    expect(await wrap).toMatchObject({ wrapped: false, reason: "not_running" });
    expect(ledger.get(task.id)).toMatchObject({ status: "pending", resume_count: 1 });
    expect(ledger.get(task.id)?.wrap_up_requested).toBeUndefined();
  });

  it("surfaces persistence failure and permits an explicit retry", async () => {
    const call = await idle();
    const task = await assign();
    const persist = vi.spyOn(ledger as unknown as { persist(): Promise<void> }, "persist");
    persist.mockRejectedValueOnce(new Error("fixture failure"));
    const body = { task_id: task.id };
    expect((await post(body)).status).toBe(500);
    expect(ledger.get(task.id)?.wrap_up_requested).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
    expect((await post(body)).status).toBe(200);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
