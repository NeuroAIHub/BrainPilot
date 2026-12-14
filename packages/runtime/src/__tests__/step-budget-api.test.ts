import { describe, expect, it } from "vitest";
import {
  RUNTIME_ROUTES,
  ResumeTaskRequestSchema,
  TaskProgressValueSchema,
  TaskRecordSchema,
  WrapUpAgentRequestSchema,
} from "@brainpilot/protocol";
import { createServer } from "../server.js";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { MCP_TOOL_TIMEOUT_MESSAGE } from "../mcp-bridge.js";

describe("v0.3.0 protocol contract", () => {
  it("registers the wrap-up and resume routes", () => {
    expect(RUNTIME_ROUTES.wrapUpAgent).toEqual({
      method: "POST",
      path: "/sessions/:id/agents/:name/wrap-up",
    });
    expect(RUNTIME_ROUTES.resumeTask).toEqual({
      method: "POST",
      path: "/sessions/:id/tasks/:taskId/resume",
    });
  });

  it("parses the optional wrap-up/resume bodies", () => {
    expect(WrapUpAgentRequestSchema.parse({})).toEqual({});
    expect(WrapUpAgentRequestSchema.parse({ task_id: "task_000001" })).toEqual({ task_id: "task_000001" });
    expect(ResumeTaskRequestSchema.parse({})).toEqual({});
    expect(ResumeTaskRequestSchema.parse({ additional_steps: 8, instruction: "再找两篇" }))
      .toMatchObject({ additional_steps: 8, instruction: "再找两篇" });
    expect(ResumeTaskRequestSchema.safeParse({ additional_steps: 0 }).success).toBe(false);
  });

  it("keeps task records and progress events backward-compatible", () => {
    const base = {
      id: "task_000001",
      seq: 1,
      created_by: "principal",
      assigned_to: "librarian",
      content: "find 3 papers",
      status: "pending" as const,
      created_at: 1,
    };
    expect(TaskRecordSchema.parse(base)).toMatchObject({ status: "pending" });
    expect(TaskRecordSchema.parse({
      ...base,
      status: "replied",
      partial: true,
      outcome: "partial",
      max_steps: 36,
      steps_used: 36,
      resume_count: 0,
      artifacts: ["docs/reports/x.md"],
    })).toMatchObject({ partial: true, outcome: "partial", max_steps: 36 });
    expect(TaskProgressValueSchema.parse({
      task_id: "task_000001",
      agent: "librarian",
      step: 5,
      max_steps: 36,
      summary: "已找到 5 篇候选，正在核验 DOI",
      created_at: 1,
    }).summary).toContain("5 篇");
  });

  it("serves the wrap-up route with a typed 409 when nothing is pending", async () => {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    const app = createServer({ manager }).app;
    const session = await manager.createSession();
    try {
      const res = await app.request(`/sessions/${session.id}/agents/librarian/wrap-up`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ wrapped: false, reason: "no_pending_task" });
    } finally {
      manager.shutdown();
    }
  });

  it("serves the resume route with a typed 404 for an unknown task", async () => {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    const app = createServer({ manager }).app;
    const session = await manager.createSession();
    try {
      const res = await app.request(`/sessions/${session.id}/tasks/task_999999/resume`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ additional_steps: 4 }),
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ resumed: false, reason: "not_found" });
    } finally {
      manager.shutdown();
    }
  });
});

describe("MCP timeout copy", () => {
  it("does not encourage an identical retry", () => {
    expect(MCP_TOOL_TIMEOUT_MESSAGE).not.toContain("稍后再试");
    expect(MCP_TOOL_TIMEOUT_MESSAGE).toContain("不要原样重试");
    expect(MCP_TOOL_TIMEOUT_MESSAGE).toContain("换别的来源");
  });
});
