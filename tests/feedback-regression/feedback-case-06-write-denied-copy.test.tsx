/**
 * Feedback case 06 — a write outside durable storage must be explained in
 * product language, without leaking the internal path.
 *
 * Hard constraints:
 *  - the tool result the model receives is byte-identical to before;
 *  - only this denial is rewritten — ordinary tool errors keep their details.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars),
  };
});

import { EventBus } from "../../packages/runtime/src/event-bus";
import { MasAgent } from "../../packages/runtime/src/mas-agent";
import { applyManagedPathToolCall } from "../../packages/runtime/src/managed-path-rewrite";
import type { SystemMessageView } from "../../packages/web/src/contracts/backend";
import { toSystemMessageView } from "../../packages/web/src/contexts/newUiEvents";
import { SystemMessageBubble } from "../../packages/web/src/components/chat/SystemMessageBubble";

const DENIED_PATH = "/root/.bp-root/workspaces/s1/report.md";

/** The exact deny reason the model receives; must never be rewritten. */
const MODEL_FACING_REASON =
  `Refusing write outside durable storage (${DENIED_PATH}). ` +
  "Use a relative path (cwd is the session workspace) or the persistent library path. " +
  "Absolute /workspace is rewritten to the session workspace; other container paths " +
  "are not persisted across sandbox recycle.";

const TRACEBACK =
  "Traceback (most recent call last):\n" +
  '  File "/root/.bp-root/workspaces/s1/run.py", line 3, in <module>\n' +
  "    1 / 0\n" +
  "ZeroDivisionError: division by zero";

function writeDeniedSession(result: string, toolName = "write", args: Record<string, unknown> = { path: DENIED_PATH }) {
  let listener: ((event: unknown) => void) | undefined;
  return {
    subscribe(next: (event: unknown) => void) {
      listener = next;
      return () => {};
    },
    async prompt() {
      listener?.({ type: "turn_start" });
      listener?.({
        type: "tool_execution_start",
        toolCallId: "tc-write",
        toolName,
        args,
      });
      listener?.({
        type: "tool_execution_end",
        toolCallId: "tc-write",
        toolName,
        isError: true,
        result,
      });
      listener?.({ type: "turn_end" });
      listener?.({ type: "agent_end", messages: [], willRetry: false });
    },
    async abort() {},
    dispose() {},
  };
}

async function runAgent(result: string, toolName = "write", args?: Record<string, unknown>) {
  const bus = new EventBus();
  const captured: Array<{ type: string; message?: string; details?: string; content?: string; code?: string }> = [];
  bus.subscribe((event) => captured.push(event as never));
  const agent = new MasAgent({
    sessionId: "write-denied",
    name: "Engineer",
    role: "expert",
    session: writeDeniedSession(result, toolName, args) as never,
    bus,
  });
  await agent.prompt("write the report");
  return captured;
}

describe("feedback-case-06 write outside durable storage", () => {
  it("shows an actionable location message and never the internal path", async () => {
    const captured = await runAgent(MODEL_FACING_REASON);
    const view = captured.find((event) => event.type === "system_message") as unknown as SystemMessageView;
    expect(view).toBeDefined();
    expect(view.code).toBe("TOOL_WRITE_DENIED");
    // The system card itself carries no container path, even in raw state.
    expect(view.details ?? "").not.toContain("/root/.bp-root");

    const html = renderToStaticMarkup(<SystemMessageBubble view={view} />);
    const primary = html.split("<details")[0]!;

    expect(primary).toContain("无法写入此位置");
    expect(primary).toContain("可写入：当前会话、长期资料库");
    // Naming the same tiers the file panel shows, not a container path.
    expect(primary).toContain("当前会话");
    expect(primary).toContain("长期资料库");
    expect(html).not.toContain("/root/.bp-root");
    // Feedback 22c — the main line already says everything; no expandable
    // "技术详情" duplicate, and no leftover English deny text.
    expect(html).not.toContain("<details");
    expect(html).not.toContain("技术详情");
    expect(html).not.toContain("Refusing write");
  });

  it("renders a pre-fix TOOL_FAILED event exactly like the new format", async () => {
    const captured = await runAgent(MODEL_FACING_REASON);
    const newView = captured.find((event) => event.type === "system_message") as unknown as SystemMessageView;
    expect(newView.code).toBe("TOOL_WRITE_DENIED");

    // What a conversation saved before the fix actually contains: the generic
    // headline plus the raw English denial (with its container path) in
    // details. No disk migration — replay classifies it by the shared prefix.
    const oldView = toSystemMessageView({
      type: "system_message",
      session_id: "write-denied",
      level: "warning",
      message: "这一步失败了，正在换方式",
      details: MODEL_FACING_REASON,
      code: "TOOL_FAILED",
      agent: "Engineer",
      recoverable: true,
    } as never);

    const newHtml = renderToStaticMarkup(<SystemMessageBubble view={newView} />);
    const oldHtml = renderToStaticMarkup(<SystemMessageBubble view={oldView} />);
    expect(oldHtml).toBe(newHtml);
    expect(oldHtml).toContain("无法写入此位置");
    expect(oldHtml).not.toContain("/root/.bp-root");
    expect(oldHtml).not.toContain("Refusing write");
    expect(oldHtml).not.toContain("<details");
  });

  it("leaves the model-facing tool result byte-identical", async () => {
    // 1) The Pi extension's block reason is what the model retries against.
    const blocked = applyManagedPathToolCall({
      toolName: "write",
      input: { path: DENIED_PATH },
      roots: { cwd: "/tmp/session-workspace", persistentDir: "/tmp/session-data" },
    });
    expect(blocked).toEqual({ block: true, reason: MODEL_FACING_REASON });

    // 2) The same raw text reaches the tool-result stream (no truncation,
    //    path stripping, translation, or re-wrapping).
    const captured = await runAgent(MODEL_FACING_REASON);
    const result = captured.find((event) => event.type === "TOOL_CALL_RESULT");
    expect(result?.content).toBe(MODEL_FACING_REASON);
  });

  it("keeps an ordinary Traceback error's details unchanged", async () => {
    const captured = await runAgent(TRACEBACK, "bash", { command: "python run.py" });
    const view = captured.find((event) => event.type === "system_message") as unknown as SystemMessageView;
    expect(view).toBeDefined();
    expect(view.code).toBe("TOOL_FAILED");
    expect(view.message).toBe("步骤失败，改用其他方式");
    expect(view.details).toBe(TRACEBACK);

    // Not scrubbed, not translated, not hidden: only the write denial changes.
    const html = renderToStaticMarkup(<SystemMessageBubble view={view} />);
    expect(html).toContain("ZeroDivisionError: division by zero");
    expect(html).toContain("/root/.bp-root/workspaces/s1/run.py");
    // Feedback 22c — ordinary failures keep their expandable details.
    expect(html).toContain("<details");
    expect(html).toContain("技术详情");
  });
});
