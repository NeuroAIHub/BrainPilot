import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeSessionState } from "../contracts/backend";
import { TaskDelivery } from "../contexts/taskDelivery";
import { api } from "../utils/api";

const run = { sessionId: "one", active: true, atMs: 1, runId: "r", canAdjust: true };
const accepted = { accepted: true, queued: true, runId: "r", delivery: "steer" };
const post = vi.fn();
const wait = () => new Promise(resolve => setTimeout(resolve, 1));

beforeEach(() => {
  post.mockReset();
  vi.stubGlobal("fetch", post);
});
afterEach(() => vi.unstubAllGlobals());

describe("in-flight task changes", () => {
  it.each([
    [{ active: true, runId: "r" }, false],
    [{ ...run, active: false }, false],
    [{ ...run, runId: "  " }, false],
    [{ ...run, canAdjust: "true" }, false],
    [{ active: true, can_adjust: true, run_id: "r" }, true],
  ])("requires a positive foreground capability on the wire %o", (runState, enabled) => {
    expect(normalizeSessionState({ runState }).runState.canAdjust === true).toBe(enabled);
  });

  it("sends a closed adjustment payload and validates the complete receipt", async () => {
    post.mockResolvedValueOnce(Response.json(accepted));
    await api.sessions.adjustTask("one", "r", "keep figure", "id", "time");
    expect(post.mock.calls[0][0]).toMatch(/sessions\/one\/messages$/);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
      type: "adjust_task", session_id: "one", run_id: "r", adjustment: "keep figure",
      data: { uuid: "id", timestamp: "time" },
    });
    for (const receipt of [{ accepted: true, queued: true }, { ...accepted, runId: "s" },
      { ...accepted, delivery: "followUp" }, { ...accepted, accepted: false }]) {
      post.mockResolvedValueOnce(Response.json(receipt));
      await expect(api.sessions.adjustTask("one", "r", "text", "id", "time")).rejects.toThrow();
    }
  });

  it("retries only a known rejection with its original identity", async () => {
    post.mockResolvedValueOnce(Response.json({ error: "queue_rejected", reason: "queue_rejected" }, { status: 409 }));
    const d = new TaskDelivery("tab");
    expect(d.adjust("two", run, "text")).toBe(false);
    expect(d.adjust("one", run, "text")).toBe(true);
    expect(d.adjust("one", run, "text")).toBe(false);
    await wait();
    const [item] = d.snapshot();
    expect(item.status).toBe("rejected");
    expect(d.adjust("one", { ...run, runId: "new" }, "text", item.uuid)).toBe(false);
    expect(d.adjust("one", run, "changed", item.uuid)).toBe(false);
    post.mockResolvedValueOnce(Response.json(accepted));
    expect(d.adjust("one", run, "text", item.uuid)).toBe(true);
    await wait();
    expect(post.mock.calls[0][1].body).toEqual(post.mock.calls[1][1].body);
    expect(d.snapshot()[0].status).toBe("waiting");
  });

  it("does not resurrect a receipt if the echo precedes the POST response", async () => {
    const d = new TaskDelivery("tab");
    post.mockResolvedValueOnce(Response.json(accepted));
    d.adjust("one", run, "same");
    d.followUp("one", "r", "other", "time", "same");
    const { uuid } = d.snapshot()[0];
    const echo = { role: "user" as const, id: uuid, content: "same", createdAt: "time" };
    d.reconcile("two", [echo]);
    d.reconcile("one", [{ ...echo, role: "assistant" }]);
    expect(d.snapshot()).toHaveLength(2);
    d.reconcile("one", [echo]);
    await wait();
    expect(d.snapshot().map(x => x.uuid)).toEqual(["other"]);
  });

  it("handles stop, reload, stale events and unknown delivery without posting twice", async () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
    const d = new TaskDelivery("tab", storage);
    post.mockResolvedValueOnce(Response.json(accepted));
    d.adjust("one", run, "test");
    const [x] = d.snapshot();
    expect(new TaskDelivery("tab", storage).snapshot()[0].status).toBe("unknown");
    await wait();
    d.uncertain("one", { ...x, runId: "new", reason: "message_delivery_unknown" });
    expect(d.snapshot()[0].status).toBe("waiting");
    d.state("one", null, false);
    expect(d.snapshot()[0].status).toBe("unknown");
    expect(d.adjust("one", run, "test", x.uuid)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    d.remove("one");
    expect(data.size).toBe(0);
  });

  it("does not resume a stopped task when admission returns late", async () => {
    const d = new TaskDelivery("tab");
    post.mockResolvedValueOnce(Response.json(accepted));
    d.adjust("one", run, "test");
    d.state("one", null, false, true);
    await wait();
    expect(d.snapshot()[0].status).toBe("unknown");
  });

  it.each([
    ["message_id_conflict", "conflict"], ["task_changed", "changed"], ["message_delivery_unknown", "unknown"],
  ])("does not replay %s", async (reason, status) => {
    post.mockResolvedValueOnce(Response.json({ error: reason, reason }, { status: 409 }));
    const d = new TaskDelivery("tab");
    d.adjust("one", run, "test");
    await wait();
    expect(d.snapshot()[0].status).toBe(status);
    expect(d.adjust("one", run, "test", d.snapshot()[0].uuid)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
