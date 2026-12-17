import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createServer } from "../server.js";
import { MessageReceipts } from "../message-receipts.js";
import { SessionManager } from "../session-manager.js";
import type { AgentSessionFactory, PiAgentEvent } from "../types.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture() {
  const dataRoot = await mkdtemp(join(tmpdir(), "bp-receipts-"));
  cleanups.push(() => rm(dataRoot, { recursive: true, force: true }));
  const calls: string[] = [];
  const gate = deferred();
  const factory: AgentSessionFactory = async ({ sessionId }) => {
    const listeners = new Set<(ev: PiAgentEvent) => void>();
    const queue: string[] = [];
    let streaming = false;
    return {
      sessionId,
      get isStreaming() { return streaming; },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      async prompt(text, opts) {
        calls.push(sessionId);
        if (opts?.streamingBehavior === "followUp") { queue.push(text); return; }
        streaming = true;
        await gate.promise;
        for (const line of queue.splice(0)) {
          for (const fn of listeners) fn({
            type: "message_start", message: { role: "user", content: [{ type: "text", text: line }] },
          });
        }
        streaming = false;
      },
      async abort() { gate.resolve(); },
      setThinkingLevel() {},
      dispose() {},
    };
  };
  const start = async () => {
    const manager = new SessionManager({ dataRoot, persist: true, agentFactory: factory });
    await manager.restoreFromDisk();
    const { app } = createServer({ manager, dataRoot });
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    await new Promise<void>((done) => server.once("listening", done));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("missing loopback address");
    const base = `http://127.0.0.1:${addr.port}/sessions`;
    const close = async () => {
      gate.resolve();
      await manager.shutdownAndSave();
      if ("closeAllConnections" in server) server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    };
    cleanups.push(close);
    async function post(id: string, uuid?: string, content = "synthetic sample", agent = "principal", signal?: AbortSignal) {
      const res = await fetch(`${base}/${id}/messages`, {
        method: "POST", headers: { "content-type": "application/json" }, signal,
        body: JSON.stringify({ content, agent, data: { uuid, timestamp: new Date().toISOString() } }),
      });
      return { status: res.status, body: await res.json() };
    }
    return { manager, post, base };
  };
  return { dataRoot, start, calls, gate };
}

describe("POST /sessions/:id/messages idempotency", () => {
  it("shares concurrent acceptance, rejects conflicts, scopes IDs and preserves intentional repeats", async () => {
    const { start, calls, gate, dataRoot } = await fixture();
    const { manager, post } = await start();
    for (const id of ["one", "two"]) await manager.createSession({ id });
    const userEvents: string[] = [];
    manager.subscribe("one", (ev) => {
      if (ev.type === "TEXT_MESSAGE_CHUNK" && ev.role === "user") userEvents.push(ev.message_id);
    });
    const group = await Promise.all(Array.from({ length: 6 }, () => post("one", "id1")));
    expect(group.every((r) => r.status === 200 && r.body.accepted)).toBe(true);
    expect(new Set(group.map((r) => r.body.runId)).size).toBe(1);
    expect(group.filter((r) => r.body.duplicate)).toHaveLength(5);
    expect(calls).toEqual(["one"]);
    expect(await post("one", "id1", "changed")).toMatchObject({
      status: 409, body: { accepted: false, reason: "message_id_conflict" },
    });
    expect((await post("one", "id1", "synthetic sample", "writer")).status).toBe(409);
    expect((await post("two", "id1")).body).toMatchObject({ accepted: true });
    expect((await post("one", "id2")).body).toMatchObject({ accepted: true, queued: true });
    expect((await post("one", "id2")).body).toMatchObject({ accepted: true, queued: true, duplicate: true });
    expect(calls).toEqual(["one", "two", "one"]);
    expect(userEvents).toEqual(["id1"]);
    gate.resolve();
    await vi.waitFor(() => expect(userEvents).toEqual(["id1", "id2"]));
    const dir = join(dataRoot, ".bp/one/message-receipts");
    const names = await readdir(dir);
    expect(names).toHaveLength(2);
    for (const name of names) {
      expect(name).toMatch(/^[a-f0-9]{64}\.json$/);
      expect(await readFile(join(dir, name), "utf8")).not.toContain("synthetic sample");
    }
    expect(await readdir(join(dataRoot, "workspaces/one"))).not.toContain("message-receipts");
  });

  it("handles response loss, reload, runtime restart and a damaged reservation without replaying work", async () => {
    const { start, dataRoot, calls } = await fixture();
    const { manager, post } = await start();
    await manager.createSession({ id: "one" });
    const abort = new AbortController();
    manager.subscribe("one", (ev) => {
      if (ev.type === "TEXT_MESSAGE_CHUNK" && ev.role === "user") abort.abort();
    });
    await expect(post("one", "primary", "lost reply", "principal", abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    const replay = await post("one", "primary", "lost reply");
    expect(replay.body).toMatchObject({ accepted: true, duplicate: true });
    const dir = join(dataRoot, ".bp/one/message-receipts");
    const [primary] = await readdir(dir);
    expect((await post("one", "queued")).body.queued).toBe(true);
    await cleanups.pop()!();
    const restored = await start();
    expect(await restored.post("one", "primary", "lost reply")).toEqual(replay);
    expect(await restored.post("one", "queued")).toMatchObject({
      status: 409, body: { accepted: false, reason: "message_delivery_unknown" },
    });
    const { events } = await (await fetch(restored.base + "/one/history")).json();
    expect(events.filter((x: { message_id?: string }) => x.message_id === "primary")).toHaveLength(1);
    await writeFile(join(dir, primary!), "");
    expect(await restored.post("one", "primary", "lost reply")).toMatchObject({
      status: 409, body: { accepted: false, reason: "message_delivery_unknown" },
    });
    expect(calls).toEqual(["one", "one"]);
  });

  it("accepts two intentional concurrent identical questions with distinct UUIDs as one initial and one follow-up", async () => {
    const { start, calls } = await fixture();
    const { manager, post } = await start();
    await manager.createSession({ id: "one" });
    const responses = await Promise.all([post("one", "id1"), post("one", "id2")]);
    expect(responses.filter((r) => r.body.queued)).toHaveLength(1);
    expect(new Set(responses.map((r) => r.body.runId)).size).toBe(1);
    expect(calls).toEqual(["one", "one"]);
  });

  it("retains the old independent submission behavior without a client UUID", async () => {
    const { start, calls } = await fixture();
    const { manager, post } = await start();
    await manager.createSession({ id: "one" });
    expect((await post("one")).body.accepted).toBe(true);
    expect((await post("one")).body.accepted).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("does not dispatch when history persistence fails and does not guess whether the write was partial", async () => {
    const { start, dataRoot, calls } = await fixture();
    const { manager, post } = await start();
    await manager.createSession({ id: "one" });
    const history = join(dataRoot, ".bp/one/events.jsonl");
    await rm(history, { force: true });
    await mkdir(history);
    const expected = { status: 409, body: { accepted: false, reason: "message_delivery_unknown" } };
    expect(await post("one", "retry")).toMatchObject(expected);
    expect(await post("one", "retry")).toMatchObject(expected);
    expect(calls).toEqual([]);
    await rm(history, { recursive: true });
    expect((await post("one", "fresh")).body.accepted).toBe(true);
    expect(calls).toEqual(["one"]);
  });

  it("blocks a second writer before admission, retains the claim on exception and releases a definite refusal", async () => {
    const { dataRoot } = await fixture();
    const first = new MessageReceipts(dataRoot);
    const other = new MessageReceipts(dataRoot);
    const started = deferred();
    const release = deferred();
    const send = vi.fn(async () => { started.resolve(); await release.promise; throw new Error("interrupted"); });
    const pending = first.accept("key", "principal", "one", send);
    await started.promise;
    expect((await other.accept("key", "principal", "one", send)).reason).toBe("message_delivery_unknown");
    release.resolve();
    await expect(pending).rejects.toThrow("interrupted");
    expect((await other.accept("key", "principal", "one", send)).reason).toBe("message_delivery_unknown");
    expect(send).toHaveBeenCalledOnce();
    expect(await first.accept("other", "principal", "one", async () => ({ accepted: false }))).toEqual({ accepted: false });
    expect((await other.accept("other", "principal", "one", async () => ({ accepted: true }))).accepted).toBe(true);
  });

  it("rejects an in-flight conflict and preserves uncertainty after an exception", async () => {
    const receipts = new MessageReceipts();
    const gate = deferred();
    const send = vi.fn(async () => { await gate.promise; throw new Error("lost state"); });
    const first = receipts.accept("id", "principal", "one", send);
    expect(await receipts.accept("id", "principal", "two", send)).toMatchObject({ reason: "message_id_conflict" });
    gate.resolve();
    await expect(first).rejects.toThrow("lost state");
    expect(await receipts.accept("id", "principal", "one", send)).toMatchObject({ reason: "message_delivery_unknown" });
    expect(send).toHaveBeenCalledOnce();
  });
});
