/**
 * HTTP server (§15.4 / RUNTIME_ROUTES) — implements every Runtime route on top
 * of the SessionManager. Uses hono + @hono/node-server. The SSE endpoint
 * streams AG-UI events for a session.
 *
 * Routes (from `@brainpilot/protocol` RUNTIME_ROUTES):
 *   GET  /health, GET /metrics
 *   POST /sessions, GET /sessions, GET /sessions/:id, DELETE /sessions/:id
 *   GET  /sessions/:id/state, POST /sessions/:id/messages
 *   GET  /sse/:id  (+ alias GET /sessions/:id/events)
 *   POST /sessions/:id/interrupt, GET /sessions/:id/agents, POST /sessions/:id/evict
 */
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Hono, type MiddlewareHandler } from "hono";
import { serve } from "@hono/node-server";
import { stream } from "hono/streaming";
import {
  CreateSessionRequestSchema,
  isManagedId,
  UpdateSessionRequestSchema,
  SendMessageRequestSchema,
  InterruptRequestSchema,
  WrapUpAgentRequestSchema,
  ResumeTaskRequestSchema,
  SetRuntimeCapabilitiesRequestSchema,
  TraceDependencyDecisionRequestSchema,
  TraceStateTokenRequestSchema,
  WriteFileRequestSchema,
} from "@brainpilot/protocol";
import { join } from "node:path";
import { SessionManager, type SessionManagerOptions } from "./session-manager.js";
import { mountDrafts } from "./draft-routes.js";
import { ManagedPathError } from "./managed-files.js";
import { HistoryReadError } from "./event-history.js";
import { resolveKbPaths } from "./tools/kb/paths.js";
import { ev } from "./events.js";
import { applyDefaultPiAgentDir, PI_AGENT_DIR_NOT_WRITABLE } from "./pi-agent-dir.js";

function publicFileError(error: unknown): string {
  return error instanceof ManagedPathError ? error.message : "file operation failed";
}

const validSession: MiddlewareHandler = async (c, next) => {
  if (!isManagedId(c.req.param("id"))) return c.json({ error: "invalid session id" }, 400);
  await next();
};

export function createServer(opts: SessionManagerOptions & {
  manager?: SessionManager;
  /** Injectable process identity for tests; production generates one at boot. */
  instanceId?: string;
} = {}): {
  app: Hono;
  manager: SessionManager;
} {
  // Defense-in-depth for direct `node server.js` launches (the CLI/orchestrator
  // already injects this before the process starts). Pi reads
  // `PI_CODING_AGENT_DIR` through getAgentDir(), so pin it to the data dir
  // before any agent — and therefore any Pi import — can run.
  applyDefaultPiAgentDir(opts.dataRoot ?? process.env.BP_DATA_DIR ?? join(process.cwd(), ".bp-data"));

  const manager = opts.manager ?? new SessionManager(opts);
  const app = new Hono();
  const instanceId = opts.instanceId ?? process.env.BP_RUNTIME_INSTANCE_ID ?? randomUUID();

  // Never let a runtime exception degrade into Hono's text/plain "Internal
  // Server Error": the backend relays this body verbatim and the web client
  // needs JSON to show an actionable message. The agent-dir code is stable and
  // carries a key-free path/reason for the UI.
  app.onError((err, c) => {
    const typed = err as Error & { code?: string; path?: string; reason?: string };
    if (typed.code === PI_AGENT_DIR_NOT_WRITABLE) {
      return c.json({
        error: typed.message,
        code: typed.code,
        path: typed.path,
        reason: typed.reason,
      }, 500);
    }
    if (err instanceof ManagedPathError) return c.json({ error: err.message }, 400);
    if (typed.path) return c.json({ error: "file operation failed" }, 500);
    return c.json({ error: typed.message || String(err) }, 500);
  });

  app.get("/health", (c) => c.json({ status: "ok", instanceId }));

  app.get("/metrics", (c) => c.json(manager.metrics()));

  app.put("/runtime/capabilities", async (c) => {
    const parsed = SetRuntimeCapabilitiesRequestSchema.safeParse(await safeBody(c));
    if (!parsed.success) return c.json({ error: "invalid capabilities" }, 400);
    await manager.setRuntimeCapabilities(parsed.data.capabilities);
    return c.json({ capabilities: parsed.data.capabilities });
  });

  app.get("/mcp/status", async (c) => c.json(await manager.getMcpRuntimeStatus()));

  app.use("/sessions/:id/*", validSession);
  mountDrafts(app, manager);
  app.use("/sse/:id", validSession);

  app.post("/sessions", async (c) => {
    const body = await safeBody(c);
    const parsed = CreateSessionRequestSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid body" }, 400);
    if (parsed.data.id !== undefined && !isManagedId(parsed.data.id)) {
      return c.json({ error: "invalid session id" }, 400);
    }
    const session = await manager.createSession(parsed.data);
    return c.json({ id: session.id, session }, 201);
  });

  app.get("/sessions", async (c) => c.json({ sessions: await manager.listSessions() }));

  app.get("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const s = manager.getSession(id);
    return s ? c.json(s) : c.json({ error: "not found" }, 404);
  });

  // Update session metadata and the shared reasoning effort.
  app.put("/sessions/:id", async (c) => {
    const parsed = UpdateSessionRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid body" }, 400);
    const s = await manager.updateSession(c.req.param("id"), parsed.data);
    return s ? c.json(s) : c.json({ error: "not found" }, 404);
  });

  app.delete("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    const deleted = await manager.deleteSession(id);
    return c.json({ id, deleted }, deleted ? 200 : 404);
  });

  app.get("/sessions/:id/state", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const state = manager.getSessionState(id);
    return state ? c.json(state) : c.json({ error: "not found" }, 404);
  });

  app.get("/sessions/:id/trace", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const graph = manager.getTrace(id);
    return graph ? c.json(graph) : c.json({ error: "not found" }, 404);
  });

  app.get("/sessions/:id/trace/changes", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const limit = Number(c.req.query("limit") ?? 200);
    const changes = manager.getTraceChanges(id, Number.isFinite(limit) ? limit : 200);
    return changes ? c.json({ changes }) : c.json({ error: "not found" }, 404);
  });

  app.get("/sessions/:id/audits", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const reports = manager.getAuditReports(id);
    return reports ? c.json({ reports }) : c.json({ error: "not found" }, 404);
  });

  app.post("/sessions/:id/trace/dependencies/:dependencyId/decision", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const parsed = TraceDependencyDecisionRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "decision must be accept or reject" }, 400);
    const dependency = manager.decideTraceDependency(id, c.req.param("dependencyId"), parsed.data.decision, parsed.data.reason);
    return dependency ? c.json(dependency) : c.json({ error: "dependency not found" }, 404);
  });

  app.get("/sessions/:id/trace/nodes/:nodeId/checkpoints", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const checkpoints = await manager.getTraceNodeCheckpoints(id, c.req.param("nodeId"));
    return checkpoints ? c.json({ checkpoints }) : c.json({ error: "not found" }, 404);
  });

  app.get("/sessions/:id/trace/nodes/:nodeId/rollback-preview", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    try {
      const preview = await manager.getTraceCausalRollbackPreview(id, c.req.param("nodeId"));
      return preview ? c.json(preview) : c.json({ error: "not found" }, 404);
    } catch (error) { return c.json({ error: (error as Error).message }, 400); }
  });

  app.post("/sessions/:id/trace/nodes/:nodeId/rollback", async (c) => {
    const id = c.req.param("id");
    const parsed = TraceStateTokenRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "stateToken required" }, 400);
    await manager.ensureLoaded(id);
    try {
      const result = await manager.rollbackTraceNode(id, c.req.param("nodeId"), parsed.data.stateToken);
      return result ? c.json(result) : c.json({ error: "not found" }, 404);
    } catch (error) {
      const typed = error as Error & { code?: string; conflicts?: unknown };
      const status = typed.code === "SESSION_ACTIVE" || typed.code === "STALE_WORKSPACE" || typed.code === "CAUSAL_CONFLICT" ? 409 : 400;
      return c.json({ error: typed.message, code: typed.code, conflicts: typed.conflicts }, status);
    }
  });

  app.get("/sessions/:id/trace/checkpoints/:checkpointId/diff", async (c) => {
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path required" }, 400);
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    try {
      const diff = await manager.getTraceCheckpointDiff(id, c.req.param("checkpointId"), path);
      return diff === undefined ? c.json({ error: "not found" }, 404) : c.json({ diff });
    } catch (error) { return c.json({ error: (error as Error).message }, 400); }
  });

  app.get("/sessions/:id/trace/checkpoints/:checkpointId/restore-preview", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    try {
      const preview = await manager.getTraceRestorePreview(id, c.req.param("checkpointId"));
      return preview ? c.json(preview) : c.json({ error: "not found" }, 404);
    } catch (error) { return c.json({ error: (error as Error).message }, 400); }
  });

  app.post("/sessions/:id/trace/checkpoints/:checkpointId/restore", async (c) => {
    const id = c.req.param("id");
    const parsed = TraceStateTokenRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "stateToken required" }, 400);
    await manager.ensureLoaded(id);
    try {
      const result = await manager.restoreTraceCheckpoint(id, c.req.param("checkpointId"), parsed.data.stateToken);
      return result ? c.json(result) : c.json({ error: "not found" }, 404);
    } catch (error) {
      const code = (error as Error & { code?: string }).code;
      return c.json({ error: (error as Error).message, code }, code === "SESSION_ACTIVE" || code === "STALE_WORKSPACE" ? 409 : 400);
    }
  });

  // Per-run + per-session usage stats — see RUNTIME_ROUTES.getSessionStats.
  // Persisted alongside the session at `.bp/<sid>/stats.json`; returns the
  // in-memory snapshot fed by MasAgent.onRunStats.
  app.get("/sessions/:id/stats", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    const stats = manager.getSessionStats(id);
    return stats ? c.json(stats) : c.json({ error: "not found" }, 404);
  });

  // Persisted event history (events.jsonl) — see RUNTIME_ROUTES.getSessionHistory.
  // Used by the web to rehydrate chat after a runtime restart; SSE only replays
  // the in-memory ring buffer.
  app.get("/sessions/:id/history", async (c) => {
    const id = c.req.param("id");
    const limitQ = c.req.query("limit");
    const limit = limitQ !== undefined ? Number(limitQ) : undefined;
    try {
      const result = await manager.readEventHistory(id, {
        limit: Number.isFinite(limit) ? (limit as number) : undefined,
        cursor: c.req.query("cursor"), signal: c.req.raw.signal,
      });
      if (!result) return c.json({ error: "not found" }, 404);
      return c.json(result);
    } catch (error) {
      if (error instanceof HistoryReadError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  });

  app.post("/sessions/:id/messages", async (c) => {
    const id = c.req.param("id");
    const body = await safeBody(c);
    const parsed = SendMessageRequestSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid body" }, 400);
    await manager.ensureLoaded(id);
    if (parsed.data.type === "adjust_task") {
      const res = await manager.adjustTask(id, parsed.data);
      if (res.reason) return c.json({ ...res, error: res.reason }, 409);
      return c.json(res);
    }

    if (!manager.getSession(id)) return c.json({ error: "not found" }, 404);

    // ask_user reply branch: resolve the outstanding request.
    const data = parsed.data;
    if ("type" in data && data.type === "user_input_response") {
      if (data.session_id !== id) {
        return c.json({ error: "session_id does not match route" }, 400);
      }
      const result = await manager.answerInput(id, data.request_id, data.answer);
      if (result === "stale") {
        return c.json(
          { status: "stale", reason: "question_expired", error: "This question is no longer pending." },
          409,
        );
      }
      if (result === "invalid") return c.json({ error: "invalid answer" }, 400);
      if (result === "persist_failed") {
        return c.json(
          { status: "retry", reason: "persistence_unavailable", error: "Could not save the answer. Please retry." },
          503,
        );
      }
      return c.json({ status: "ok" });
    }

    // Normal message branch.
    if (!("content" in data)) return c.json({ error: "invalid body" }, 400);
    const res = await manager.sendMessage(id, data.content, data.agent ?? "principal", {
      uuid: data.data?.uuid,
    });
    if (res.reason) return c.json({ ...res, error: res.reason }, 409);
    return c.json(res);
  });

  app.post("/sessions/:id/interrupt", async (c) => {
    const id = c.req.param("id");
    const body = await safeBody(c);
    const parsed = InterruptRequestSchema.safeParse(body);
    const agent = parsed.success ? parsed.data.agent : undefined;
    await manager.ensureLoaded(id);
    const interrupted = await manager.interrupt(id, agent);
    return c.json({
      interrupted,
      scope: agent ? "agent" : "session",
      ...(!interrupted ? { reason: "already_idle" as const } : {}),
    });
  });

  // Soft early delivery: keep the expert's tool work, make the next step final.
  app.post("/sessions/:id/agents/:name/wrap-up", async (c) => {
    const id = c.req.param("id");
    const name = c.req.param("name");
    // Keep an absent body compatible with older clients. Invalid JSON must
    // never be interpreted as permission to wrap the next available task.
    const raw = await c.req.text();
    let body: unknown = {};
    if (raw.length > 0) {
      try { body = JSON.parse(raw); }
      catch { return c.json({ error: "invalid wrap-up request" }, 400); }
    }
    const parsed = WrapUpAgentRequestSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid wrap-up request" }, 400);
    await manager.ensureLoaded(id);
    const result = await manager.requestWrapUp(id, name, parsed.data.task_id, parsed.data.resume_count);
    return c.json(result, result.wrapped ? 200 : 409);
  });

  // Continue a partial/interrupted task with the same expert (same context).
  app.post("/sessions/:id/tasks/:taskId/resume", async (c) => {
    const id = c.req.param("id");
    const taskId = c.req.param("taskId");
    const body = await safeBody(c);
    const parsed = ResumeTaskRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ resumed: false, reason: "not_found" as const }, 400);
    }
    await manager.ensureLoaded(id);
    const result = await manager.resumeTask(
      id,
      "principal",
      taskId,
      parsed.data.additional_steps,
      parsed.data.instruction,
    );
    return c.json(result, result.resumed ? 200 : result.reason === "still_pending" ? 409 : 404);
  });

  app.post("/sessions/:id/tools/:toolCallId/interrupt", async (c) => {
    const id = c.req.param("id");
    const toolCallId = c.req.param("toolCallId");
    await manager.ensureLoaded(id);
    const result = await manager.interruptTool(id, toolCallId);
    const body = { ...result, toolCallId };
    return c.json(body, result.reason === "timeout" ? 504 : 200);
  });

  app.get("/sessions/:id/agents", async (c) => {
    const id = c.req.param("id");
    await manager.ensureLoaded(id);
    return c.json({ agents: manager.listAgents(id) });
  });

  app.post("/sessions/:id/evict", async (c) => {
    const res = await manager.evictSession(c.req.param("id"));
    return c.json(res, res.evicted ? 200 : 404);
  });

  // ---- Workspace files (read off disk; independent of in-memory session) ----
  app.get("/sessions/:id/files", async (c) => {
    try {
      const files = await manager.listSessionFiles(c.req.param("id"), c.req.query("path") ?? "");
      return c.json(files); // bare array — matches the SPA's file-list contract
    } catch (err) {
      return c.json({ error: publicFileError(err) }, 400);
    }
  });

  app.get("/sessions/:id/files/content", async (c) => {
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path required" }, 400);
    try {
      return c.json(await manager.readSessionFile(c.req.param("id"), path));
    } catch (err) {
      return c.json({ error: publicFileError(err) }, 404);
    }
  });

  app.get("/sessions/:id/files/raw", async (c) => {
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path required" }, 400);
    try {
      const range = c.req.header("range");
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (!match) return c.json({ error: "only one explicit bytes range is supported" }, 416);
        const result = await manager.readSessionFileRange(c.req.param("id"), path, Number(match[1]), match[2] ? Number(match[2]) : undefined);
        c.header("Content-Type", "application/octet-stream");
        c.header("Content-Length", String(result.buffer.length));
        c.header("Content-Range", `bytes ${result.start}-${result.end}/${result.totalSize}`);
        c.header("Accept-Ranges", "bytes");
        return c.body(result.buffer as unknown as ArrayBuffer, 206);
      }
      const buf = await manager.readSessionFileRaw(c.req.param("id"), path);
      c.header("Content-Type", "application/octet-stream");
      c.header("Content-Length", String(buf.length));
      c.header("Accept-Ranges", "bytes");
      return c.body(buf as unknown as ArrayBuffer);
    } catch (err) {
      return c.json({ error: publicFileError(err) }, 404);
    }
  });

  app.delete("/sessions/:id/files", async (c) => {
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path required" }, 400);
    try {
      const deleted = await manager.deleteSessionFile(c.req.param("id"), path);
      return c.json({ deleted }, deleted ? 200 : 404);
    } catch (err) {
      return c.json({ error: publicFileError(err) }, 400);
    }
  });

  // #47/#256: upload a file into the workspace. Two shapes negotiated by
  // Content-Type. Path-traversal guard + configurable size cap
  // (BP_UPLOAD_MAX_BYTES) live in SessionManager.
  app.post("/sessions/:id/files", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    // #256: raw streaming upload — bytes are the request body, path is in ?path=.
    if (contentType.includes("application/octet-stream")) {
      const path = c.req.query("path");
      if (!path || path.trim() === "") {
        return c.json({ error: "path query parameter is required" }, 400);
      }
      try {
        const res = await manager.writeSessionFileStream(
          c.req.param("id"),
          path,
          c.req.raw.body,
        );
        return c.json(res, 201);
      } catch (err) {
        // path traversal / oversize → 400 (client error), not 500
        return c.json({ error: publicFileError(err) }, 400);
      }
    }
    // #47: base64 JSON body (backward-compatible / small files).
    const parsed = WriteFileRequestSchema.safeParse(await safeBody(c));
    if (!parsed.success) {
      return c.json({ error: "path and contentBase64 are required" }, 400);
    }
    try {
      const res = await manager.writeSessionFile(
        c.req.param("id"),
        parsed.data.path,
        parsed.data.contentBase64,
      );
      return c.json(res, 201);
    } catch (err) {
      const msg = publicFileError(err);
      // path traversal / oversize → 400 (client error), not 500
      return c.json({ error: msg }, 400);
    }
  });

  const sseHandler = async (id: string, c: import("hono").Context) => {
    await manager.ensureLoaded(id);
    if (!manager.getSession(id)) return c.json({ error: "not found" }, 404);
    c.header("Content-Type", "text/event-stream");
    c.header("Cache-Control", "no-cache");
    c.header("Connection", "keep-alive");
    return stream(c, async (s) => {
      let closed = false;
      const send = (event: unknown) => {
        if (closed) return;
        void s.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      // Replay buffered events, then live-subscribe.
      for (const e of manager.recentEvents(id)) send(e);
      const unsub = manager.subscribe(id, send);
      // recentEvents ends with fresh authority frames even when the byte-bound
      // ring evicted older state or Trace deltas.
      s.onAbort(() => {
        closed = true;
        unsub?.();
      });
      // Keep the stream open until the client disconnects.
      await new Promise<void>((resolve) => {
        const iv = setInterval(() => {
          if (closed) {
            clearInterval(iv);
            resolve();
          } else {
            void s.write(": ping\n\n");
          }
        }, 15000);
      });
    });
  };
  app.get("/sse/:id", (c) => sseHandler(c.req.param("id"), c));
  app.get("/sessions/:id/events", (c) => sseHandler(c.req.param("id"), c));

  return { app, manager };
}

async function safeBody(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

/**
 * Local-only loopback marker set by LocalProcessOrchestrator on its spawned
 * runtime child. Standalone/container launches never set it and therefore keep
 * the default bind behavior of @hono/node-server. Do not infer this from
 * BP_MODE.
 */
const LOCAL_RUNTIME_LOOPBACK_ENV = "BP_LOCAL_RUNTIME_LOOPBACK";

export interface StartServerOptions extends SessionManagerOptions {
  port?: number;
  manager?: SessionManager;
  /** Stable identity for this Runtime process; generated when omitted. */
  instanceId?: string;
}

export async function startServer(opts: StartServerOptions = {}): Promise<{
  manager: SessionManager;
  port: number;
  close: () => Promise<void>;
}> {
  const { app, manager } = createServer(opts);

  // #287: complete or recover the persistent-library layout migration before
  // restoring sessions or accepting requests. Unlike session restore, this is
  // a readiness gate: serving a half-migrated /data tree could split or hide
  // user data, so initialization failures intentionally abort startup.
  await manager.ensurePersistentLayout();

  // Restore sessions persisted under `<dataRoot>/.bp/*/meta.json` before we
  // accept the first HTTP request, so `GET /sessions` reflects history on
  // boot instead of an empty list. Persist defaults to true on the manager
  // (see SessionManagerOptions); we only skip restore when the caller
  // explicitly disabled persistence.
  if (opts.persist !== false) {
    try {
      const restored = await manager.restoreFromDisk();
      if (restored.length) {
        // eslint-disable-next-line no-console
        console.log(`[runtime] restored ${restored.length} session(s) from disk`);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[runtime] session restore failed:", err);
    }
  }

  // Materialize the built-in skills into <dataRoot>/bp_template/skills before we
  // accept requests, so they are loadable AND user-visible/editable from the
  // first agent on — including a pure `docker compose up` where no CLI scaffold
  // ever ran. Best-effort (the method swallows its own errors).
  await manager.ensureSkillsMaterialized();

  // Same lifecycle for the KnowledgeBase Python scripts (issue #378 Part 1) —
  // populate ~/.brainpilot/KnowledgeBase/ so npm-installed users' "Set up
  // Python environment" / "Set up Models" buttons find setup_env.py /
  // setup_models.py / build_kb.py / model_server.py without a repo clone.
  // Skipped when BP_KB_ROOT is set or a git-checkout sibling KB is present.
  await manager.ensureKbMaterialized();

  // Log the resolved KB root once so a silent fall-through to the user-level
  // default (or a stale BP_KB_ROOT) is visible in the boot log. Reviewers
  // asked for this on #379 — the Part 3 precedence is fine but its silent
  // switches were the whole reason the two resolvers had drifted apart.
  try {
    const kb = resolveKbPaths();
    // eslint-disable-next-line no-console
    console.info(`[kb] resolved root: ${kb.root}${process.env.BP_KB_ROOT?.trim() ? " (via BP_KB_ROOT)" : ""}`);
  } catch {
    // never let a diagnostic log block startup
  }

  const port =
    opts.port ??
    (process.env.PORT ? Number(process.env.PORT) : undefined) ??
    (process.env.BP_RUNTIME_PORT ? Number(process.env.BP_RUNTIME_PORT) : undefined) ??
    8081;

  // Wait for the socket to be bound so callers (and tests using `port: 0`)
  // can talk to the server / read the kernel-assigned port immediately.
  // Local CLI children get an explicit loopback bind so an inherited
  // BP_HOST=0.0.0.0 cannot expose the single-machine runtime. Standalone and
  // container launches (no marker) omit hostname and keep the existing default.
  const localLoopbackOnly = process.env[LOCAL_RUNTIME_LOOPBACK_ENV] === "1";
  let boundPort = port;
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve(
      {
        fetch: app.fetch,
        port,
        ...(localLoopbackOnly ? { hostname: "127.0.0.1" } : {}),
      },
      (info) => {
        boundPort = info.port;
        resolve(s);
      },
    );
  });

  // §R-4: surface the opt-in memory budget at boot (only when active).
  const memLimitMb = process.env.BP_MEM_LIMIT_MB;
  if (memLimitMb && Number(memLimitMb) > 0) {
    // eslint-disable-next-line no-console
    console.log(`[runtime] memory budget: ${Number(memLimitMb)}MB (soft watchdog @85%)`);
  }

  // §7 L4 global safety net.
  const onFatal = async (err: unknown) => {
    try {
      await manager.emergencySaveAll();
    } catch {
      /* best effort */
    }
    // eslint-disable-next-line no-console
    console.error("[runtime] fatal:", err);
  };
  process.on("uncaughtException", (err) => void onFatal(err));
  process.on("unhandledRejection", (reason) => void onFatal(reason));

  let closePromise: Promise<void> | null = null;
  return {
    manager,
    port: boundPort,
    close: () => {
      if (closePromise) return closePromise;
      const socketClosed = new Promise<void>((resolve) => {
        (server as { close: (cb?: () => void) => void }).close(() => resolve());
      });
      closePromise = manager.shutdownAndSave().then(() => socketClosed);
      return closePromise;
    },
  };
}

// Allow `node dist/server.js` to boot directly. Use pathToFileURL for the
// main-module check so it works on Windows too — a naive `file://${argv[1]}`
// never matches import.meta.url there (backslashes, drive letter, file:///).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startServer().then((running) => {
    // eslint-disable-next-line no-console
    console.log(`[runtime] listening on :${running.port} (mock=${process.env.BP_MOCK ?? "0"})`);
    let stopping = false;
    const stop = async (): Promise<void> => {
      if (stopping) return;
      stopping = true;
      await running.close();
    };
    process.once("SIGTERM", () => void stop());
    process.once("SIGINT", () => void stop());
  });
}
