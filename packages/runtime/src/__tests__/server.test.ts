import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, startServer } from "../server.js";
import { SessionManager } from "../session-manager.js";
import { PERSISTENT_LAYOUT_MARKER } from "../persistent-layout.js";
import { mockAgentFactory } from "../agent-factory.js";
import { WorkspaceCheckpointStore } from "../workspace-checkpoints.js";
import { PiAgentDirNotWritableError } from "../pi-agent-dir.js";

/**
 * HTTP surface smoke test. Drives every non-SSE RUNTIME_ROUTE via app.request
 * (hono's in-process fetch) without binding a port.
 */
describe("HTTP server (RUNTIME_ROUTES)", () => {
  function app() {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    return createServer({ manager }).app;
  }

  it("GET /health", async () => {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    const res = await createServer({ manager, instanceId: "runtime-test-1" }).app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", instanceId: "runtime-test-1" });
  });

  it("GET /metrics", async () => {
    const res = await app().request("/metrics");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      activeSessions: number;
      memRss: number;
      memLimitBytes: number | null;
      memRatio: number | null;
    };
    expect(body.activeSessions).toBe(0);
    expect(body.memRss).toBeGreaterThan(0);
    // Opt-in budget unset by default → null (single-user / no throttle).
    expect(body.memLimitBytes).toBeNull();
    expect(body.memRatio).toBeNull();
  });

  it("accepts only allowlisted backend-managed runtime capabilities", async () => {
    const a = app();
    const enabled = await a.request("/runtime/capabilities", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capabilities: ["builtin.monitor"] }),
    });
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toEqual({ capabilities: ["builtin.monitor"] });
    expect((await a.request("/runtime/capabilities", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capabilities: ["arbitrary.code"] }),
    })).status).toBe(400);
  });

  it("GET /mcp/status reports the observed runtime state", async () => {
    const res = await app().request("/mcp/status");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "unconfigured", servers: [] });
  });

  it("serves checkpoint diff/preview and restores through the trace API", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-checkpoint-api-"));
    let manager: SessionManager | undefined;
    try {
      manager = new SessionManager({ dataRoot, persist: true, agentFactory: mockAgentFactory });
      await manager.createSession({ id: "checkpoint-api" });
      const workspace = join(dataRoot, "workspaces", "checkpoint-api");
      const store = new WorkspaceCheckpointStore("checkpoint-api", workspace, join(dataRoot, ".bp", "checkpoint-api"));
      await writeFile(join(workspace, "value.txt"), "old\n", "utf8");
      const checkpoint = await store.capture("principal");
      await writeFile(join(workspace, "value.txt"), "new\n", "utf8");
      const a = createServer({ manager }).app;

      const diff = await a.request(`/sessions/checkpoint-api/trace/checkpoints/${checkpoint.id}/diff?path=value.txt`);
      expect(diff.status).toBe(200);
      expect((await diff.json()) as { diff: string }).toMatchObject({ diff: expect.stringContaining("+old") });
      const preview = await a.request(`/sessions/checkpoint-api/trace/checkpoints/${checkpoint.id}/restore-preview`);
      const body = await preview.json() as { stateToken: string };
      const restored = await a.request(`/sessions/checkpoint-api/trace/checkpoints/${checkpoint.id}/restore`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stateToken: body.stateToken }),
      });
      expect(restored.status).toBe(200);
      expect(await readFile(join(workspace, "value.txt"), "utf8")).toBe("old\n");
    } finally {
      // Restore emits durable trace/task state asynchronously. Settle those
      // writes and stop Monitor/background work before deleting the fixture
      // root so cleanup cannot race a late mkdir/write and fail with ENOTEMPTY.
      if (manager) await manager.shutdownAndSave();
      await rm(dataRoot, { recursive: true, force: true });
    }
  });

  it("returns a truthful terminal response for an unknown tool call", async () => {
    const a = app();
    const created = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Tools" }),
    });
    const { id } = await created.json() as { id: string };
    const response = await a.request(`/sessions/${id}/tools/missing/interrupt`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      interrupted: false,
      toolCallId: "missing",
      reason: "already_finished",
    });
  });

  it("full session lifecycle over HTTP", async () => {
    const a = app();
    // create
    const created = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Demo", domainResources: "base", thinkingLevel: "high" }),
    });
    expect(created.status).toBe(201);
    const { id, session } = (await created.json()) as {
      id: string;
      session: { domainResources?: string; thinkingLevel?: string };
    };
    expect(id).toBeTruthy();
    expect(session.domainResources).toBe("base");
    expect(session.thinkingLevel).toBe("high");

    const thinking = await a.request(`/sessions/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ thinkingLevel: "low" }),
    });
    expect(thinking.status).toBe(200);
    expect((await thinking.json() as { thinkingLevel: string }).thinkingLevel).toBe("low");

    // list
    const list = (await (await a.request("/sessions")).json()) as { sessions: unknown[] };
    expect(list.sessions).toHaveLength(1);

    // get
    expect((await a.request(`/sessions/${id}`)).status).toBe(200);

    // message
    const msg = await a.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hello" }),
    });
    expect(msg.status).toBe(200);
    expect((await msg.json()) as { accepted: boolean }).toMatchObject({ accepted: true });

    // agents (state authority)
    await waitFor(async () => {
      const r = (await (await a.request(`/sessions/${id}/agents`)).json()) as { agents: unknown[] };
      return r.agents.length > 0;
    });

    // state
    const state = await a.request(`/sessions/${id}/state`);
    expect(state.status).toBe(200);
    expect((await state.json()) as { domainResources?: string }).toMatchObject({ domainResources: "base" });

    // trace (Graph of Trace) — returns { meta, nodes } for an existing session
    const trace = await a.request(`/sessions/${id}/trace`);
    expect(trace.status).toBe(200);
    const graph = (await trace.json()) as { meta: { sessionId: string }; nodes: unknown[] };
    expect(graph.meta.sessionId).toBe(id);
    expect(Array.isArray(graph.nodes)).toBe(true);

    // interrupt
    const intr = await a.request(`/sessions/${id}/interrupt`, { method: "POST" });
    expect(intr.status).toBe(200);

    // evict
    const evict = await a.request(`/sessions/${id}/evict`, { method: "POST" });
    expect(evict.status).toBe(200);
    expect((await evict.json()) as { evicted: boolean }).toMatchObject({ evicted: true });
  });

  it("rejects an invalid domain-resource mode instead of silently creating full", async () => {
    const a = app();
    const invalid = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domainResources: "bsae" }),
    });
    expect(invalid.status).toBe(400);
    const list = (await (await a.request("/sessions")).json()) as { sessions: unknown[] };
    expect(list.sessions).toEqual([]);
  });

  it("PUT /sessions/:id renames and the new title survives a re-GET (#29)", async () => {
    const a = app();
    const created = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Untitled session" }),
    });
    const { id } = (await created.json()) as { id: string };

    const put = await a.request(`/sessions/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Renamed" }),
    });
    expect(put.status).toBe(200);
    expect((await put.json()) as { title: string }).toMatchObject({ id, title: "Renamed" });

    // re-GET: the new title is the persisted state, not the optimistic one
    const got = (await (await a.request(`/sessions/${id}`)).json()) as { title: string };
    expect(got.title).toBe("Renamed");

    // a blank title is ignored (idempotent) — keeps the existing title
    const blank = await a.request(`/sessions/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "   " }),
    });
    expect((await blank.json()) as { title: string }).toMatchObject({ title: "Renamed" });
  });

  it("404s for unknown session", async () => {
    const a = app();
    expect((await a.request("/sessions/nope")).status).toBe(404);
    expect((await a.request("/sessions/nope/state")).status).toBe(404);
    expect((await a.request("/sessions/nope/trace")).status).toBe(404);
    const del = await a.request("/sessions/nope", { method: "DELETE" });
    expect(del.status).toBe(404);
    const put = await a.request("/sessions/nope", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "x" }),
    });
    expect(put.status).toBe(404);
  });

  it("POST /messages with user_input_response resolves or reports stale", async () => {
    const a = app();
    const created = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "T" }),
    });
    const { id } = (await created.json()) as { id: string };

    // No outstanding request → explicit conflict, never a silent 200.
    const res = await a.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "user_input_response",
        session_id: id,
        request_id: "req_missing",
        answer: "x",
      }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      status: "stale",
      reason: "question_expired",
    });

    const mismatch = await a.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "user_input_response",
        session_id: "another-session",
        request_id: "req_missing",
        answer: "x",
      }),
    });
    expect(mismatch.status).toBe(400);

    const empty = await a.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "user_input_response",
        session_id: id,
        request_id: "req_missing",
        answer: "   ",
      }),
    });
    expect(empty.status).toBe(400);
  });

  it("POST /messages still accepts a normal content body", async () => {
    const a = app();
    const created = await a.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "T" }),
    });
    const { id } = (await created.json()) as { id: string };
    const res = await a.request(`/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hello" }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).accepted).toBe(true);
  });
});

describe("workspace file routes", () => {
  async function appWithWorkspace() {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-files-"));
    const ws = join(dataRoot, "workspaces", "s1");
    await mkdir(join(ws, "sub"), { recursive: true });
    await writeFile(join(ws, "a.txt"), "hello");
    await writeFile(join(ws, "sub", "b.txt"), "world");
    await writeFile(join(ws, "img.bin"), Buffer.from([1, 2, 3, 4]));
    const manager = new SessionManager({ persist: false, dataRoot, agentFactory: mockAgentFactory });
    return { app: createServer({ manager }).app, dataRoot };
  }

  it("lists, reads (text + raw), and deletes workspace files", async () => {
    const { app: a } = await appWithWorkspace();

    // list root (bare array, /workspace-rooted path)
    const listRes = await a.request("/sessions/s1/files?path=/workspace");
    expect(listRes.status).toBe(200);
    const files = (await listRes.json()) as Array<{ name: string; type: string; size: number }>;
    expect(files.map((f) => f.name).sort()).toEqual(["a.txt", "img.bin", "sub"]);
    expect(files.find((f) => f.name === "sub")?.type).toBe("folder");

    // read text
    const txt = await a.request("/sessions/s1/files/content?path=/workspace/a.txt");
    expect(txt.status).toBe(200);
    expect((await txt.json()) as { content: string }).toMatchObject({ content: "hello" });

    // read raw bytes
    const raw = await a.request("/sessions/s1/files/raw?path=/workspace/img.bin");
    expect(raw.status).toBe(200);
    expect(raw.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

    const range = await a.request("/sessions/s1/files/raw?path=/workspace/img.bin", { headers: { range: "bytes=1-2" } });
    expect(range.status).toBe(206);
    expect(range.headers.get("content-range")).toBe("bytes 1-2/4");
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(new Uint8Array([2, 3]));

    expect((await a.request("/sessions/s1/files/raw?path=/workspace/img.bin", { headers: { range: "bytes=-2" } })).status).toBe(416);

    // delete
    const del = await a.request("/sessions/s1/files?path=/workspace/a.txt", { method: "DELETE" });
    expect(del.status).toBe(200);
    const after = (await (await a.request("/sessions/s1/files?path=/workspace")).json()) as unknown[];
    expect(after).toHaveLength(2);
  });

  it("rejects path traversal outside the workspace", async () => {
    const { app: a } = await appWithWorkspace();
    // content + raw + delete all guard via resolveWorkspacePath → 404/400.
    expect((await a.request("/sessions/s1/files/content?path=../../../etc/passwd")).status).toBe(404);
    expect((await a.request("/sessions/s1/files/raw?path=/workspace/../../secret")).status).toBe(404);
    const del = await a.request("/sessions/s1/files?path=../escape", { method: "DELETE" });
    expect(del.status).toBe(400);
  });

  it("returns empty list for a session with no workspace yet", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/never-created/files?path=/workspace");
    expect(res.status).toBe(200);
    expect((await res.json()) as unknown[]).toEqual([]);
  });

  // #47: file upload (base64) into the workspace.
  it("uploads a file via POST and makes it readable", async () => {
    const { app: a } = await appWithWorkspace();
    const contentBase64 = Buffer.from("uploaded content").toString("base64");
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "/workspace/upload/notes.txt", contentBase64 }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { path: string; size: number };
    expect(body.path).toBe(join("upload", "notes.txt"));
    expect(body.size).toBe(Buffer.byteLength("uploaded content"));
    // readable back through the read route
    const txt = await a.request("/sessions/s1/files/content?path=/workspace/upload/notes.txt");
    expect((await txt.json()) as { content: string }).toMatchObject({ content: "uploaded content" });
  });

  it("rejects an upload that escapes the workspace with 400", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "../../../etc/evil", contentBase64: "eA==" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a malformed upload body with 400", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "" }),
    });
    expect(res.status).toBe(400);
  });

  // #256: raw streaming upload — bytes in the body, path in ?path=.
  it("uploads a file via raw octet-stream and makes it readable", async () => {
    const { app: a } = await appWithWorkspace();
    const bytes = new Uint8Array([0, 1, 2, 3, 255, 254, 128]);
    const res = await a.request("/sessions/s1/files?path=/workspace/raw/blob.bin", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { path: string; size: number };
    expect(body.path).toBe("raw/blob.bin");
    expect(body.size).toBe(bytes.byteLength);
    // exact bytes round-trip through the raw read route (binary-safe)
    const raw = await a.request("/sessions/s1/files/raw?path=/workspace/raw/blob.bin");
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(bytes);
  });

  it("rejects a raw upload with no ?path= (400)", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a raw upload that escapes the workspace with 400", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/s1/files?path=../../../etc/evil", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(res.status).toBe(400);
  });

  // #256: the configurable cap (BP_UPLOAD_MAX_BYTES) bounds both paths, and an
  // oversize raw upload leaves no partial file behind.
  it("rejects an oversize raw upload with 400 and cleans up the partial file", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-cap-"));
    await mkdir(join(dataRoot, "workspaces", "s1"), { recursive: true });
    const manager = new SessionManager({
      persist: false,
      dataRoot,
      agentFactory: mockAgentFactory,
      uploadMaxBytes: 8,
    });
    const a = createServer({ manager }).app;
    const res = await a.request("/sessions/s1/files?path=/workspace/big.bin", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(64), // 64 bytes > 8-byte cap
    });
    expect(res.status).toBe(400);
    // no partial file left on disk
    const listed = await readdir(join(dataRoot, "workspaces", "s1"));
    expect(listed).not.toContain("big.bin");
  });

  it("rejects an oversize base64 upload with 400", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-cap64-"));
    await mkdir(join(dataRoot, "workspaces", "s1"), { recursive: true });
    const manager = new SessionManager({
      persist: false,
      dataRoot,
      agentFactory: mockAgentFactory,
      uploadMaxBytes: 8,
    });
    const a = createServer({ manager }).app;
    const contentBase64 = Buffer.from("x".repeat(64)).toString("base64");
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "/workspace/big.txt", contentBase64 }),
    });
    expect(res.status).toBe(400);
  });

  // #257: uploading to /data writes the shared persistent root, readable from a
  // DIFFERENT session id via the same /data path (cross-session reuse).
  it("uploads to /data and reads it back from another session (#257)", async () => {
    const { app: a, dataRoot } = await appWithWorkspace();
    const contentBase64 = Buffer.from("reusable dataset").toString("base64");
    const up = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "/data/lib/set.csv", contentBase64 }),
    });
    expect(up.status).toBe(201);
    const body = (await up.json()) as { path: string };
    // path round-trips WITH the /data prefix
    expect(body.path).toBe("/data/lib/set.csv");

    // A different session id resolves the same /data root.
    const read = await a.request("/sessions/other-session/files/content?path=/data/lib/set.csv");
    expect(read.status).toBe(200);
    expect((await read.json()) as { content: string }).toMatchObject({ content: "reusable dataset" });

    // On disk it lives flat under data/ (#287 removed the per-user subdir).
    const onDisk = await readFile(join(dataRoot, "data", "lib", "set.csv"), "utf8");
    expect(onDisk).toBe("reusable dataset");
  });

  it("rejects a /data upload that escapes the data root with 400 (#257)", async () => {
    const { app: a } = await appWithWorkspace();
    const res = await a.request("/sessions/s1/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "/data/../workspaces/evil", contentBase64: "eA==" }),
    });
    expect(res.status).toBe(400);
  });

  // #60/#482: a composer upload staged under workspaces/local/ (the draft
  // sandbox id) must move as soon as the real session is created. The following
  // postMessage may fail, but the attachment must already belong to that session
  // rather than remaining available to an unrelated later conversation.
  it("drains a staged local upload when the real session is created (#60, #482)", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-drain-"));
    const manager = new SessionManager({ persist: true, dataRoot, agentFactory: mockAgentFactory });

    // Simulate the draft-composer upload: web POSTs against the "local" sandbox
    // id because the real session does not exist yet.
    await manager.writeSessionFile(
      "local",
      "/attachments/attachment-probe.txt",
      Buffer.from("probe payload").toString("base64"),
    );

    // The real session is created immediately before the first postMessage.
    const session = await manager.createSession({ title: "Draft" });

    // The file already lives in the agent's cwd before postMessage can fail.
    const inSession = await readFile(
      join(dataRoot, "workspaces", session.id, ".attachments", "attachment-probe.txt"),
      "utf8",
    );
    expect(inSession).toBe("probe payload");

    // ...and the staging area was drained so it can't leak into a later session.
    const staged = await readdir(join(dataRoot, "workspaces", "local"));
    expect(staged).toEqual([]);

    manager.shutdown();
  });
});

async function waitFor(pred: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!(await pred())) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("startServer boot-time restore", () => {
  it("rehydrates persisted sessions before serving the first request", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-boot-"));
    // Seed two persisted session dirs the way the runtime writes them.
    for (const seed of [
      {
        id: "11111111-1111-1111-1111-111111111111",
        title: "Persisted A",
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-02T00:00:00.000Z",
        lastActivityAt: 1780000000000,
      },
      {
        id: "22222222-2222-2222-2222-222222222222",
        title: "Persisted B",
        createdAt: "2026-06-03T00:00:00.000Z",
        updatedAt: "2026-06-04T00:00:00.000Z",
        lastActivityAt: 1780100000000,
      },
    ]) {
      const dir = join(dataRoot, ".bp", seed.id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "meta.json"), JSON.stringify(seed), "utf8");
    }

    // port: 0 → kernel-assigned; never collides with anything else
    const handle = await startServer({
      port: 0,
      dataRoot,
      persist: true,
      agentFactory: mockAgentFactory,
    });
    try {
      const layout = JSON.parse(
        await readFile(join(dataRoot, PERSISTENT_LAYOUT_MARKER), "utf8"),
      );
      expect(layout).toMatchObject({ version: 2, status: "ready" });
      const res = await fetch(`http://127.0.0.1:${handle.port}/sessions`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { sessions: Array<{ id: string; createdAt: string }> };
      const ids = body.sessions.map((s) => s.id).sort();
      expect(ids).toEqual([
        "11111111-1111-1111-1111-111111111111",
        "22222222-2222-2222-2222-222222222222",
      ]);
      const a = body.sessions.find((s) => s.id === "11111111-1111-1111-1111-111111111111")!;
      expect(a.createdAt).toBe("2026-06-01T00:00:00.000Z");
    } finally {
      await handle.close();
    }
  });
});

describe("PI_AGENT_DIR_NOT_WRITABLE HTTP surface", () => {
  it("returns JSON with the typed code instead of Hono's text 500", async () => {
    const error = new PiAgentDirNotWritableError("/tmp/locked-pi-agent", "EACCES: permission denied");
    const manager = {
      ensureLoaded: async () => {},
      getSession: () => ({ id: "s1" }),
      sendMessage: async () => { throw error; },
    } as unknown as SessionManager;
    const app = createServer({ manager }).app;

    const res = await app.request("/sessions/s1/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "hello" }),
    });

    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      code: "PI_AGENT_DIR_NOT_WRITABLE",
      path: "/tmp/locked-pi-agent",
    });
    expect(JSON.stringify(body)).not.toContain("Internal Server Error");
  });
});
