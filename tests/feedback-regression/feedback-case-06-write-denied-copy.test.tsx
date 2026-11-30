/**
 * Feedback case 06 — a write outside durable storage must be explained in
 * product language, without leaking the internal path.
 *
 * Current behavior: the runtime denies with
 * "Refusing write outside durable storage (/root/.bp-root/...). Use a relative
 * path ..." and MasAgent puts the raw text in the collapsed `details` while the
 * visible headline stays generic ("这一步失败了，正在换方式").
 *
 * Expected behavior: the visible reason says "这个位置不能写，可以写到 …" and
 * no `/root/.bp-root/...` path appears anywhere in the card. `it.fails`.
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
import type { SystemMessageView } from "../../packages/web/src/contracts/backend";
import { SystemMessageBubble } from "../../packages/web/src/components/chat/SystemMessageBubble";

function writeDeniedSession(result: string) {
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
        toolName: "write",
        args: { path: "/root/.bp-root/workspaces/s1/report.md" },
      });
      listener?.({
        type: "tool_execution_end",
        toolCallId: "tc-write",
        toolName: "write",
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

describe("feedback-case-06 write outside durable storage", () => {
  it.fails("shows an actionable location message and never the internal path", async () => {
    const bus = new EventBus();
    const captured: Array<{ type: string; message?: string; details?: string }> = [];
    bus.subscribe((event) => captured.push(event as never));

    const reason =
      "Refusing write outside durable storage (/root/.bp-root/workspaces/s1/report.md). " +
      "Use a relative path (cwd is the session workspace) or the persistent library path.";
    const agent = new MasAgent({
      sessionId: "write-denied",
      name: "Engineer",
      role: "expert",
      session: writeDeniedSession(reason) as never,
      bus,
    });

    await agent.prompt("write the report");
    const view = captured.find((event) => event.type === "system_message") as unknown as SystemMessageView;
    expect(view).toBeDefined();

    const html = renderToStaticMarkup(<SystemMessageBubble view={view} />);
    const primary = html.split("<details")[0]!;

    // Current behavior: generic headline; the raw English denial and the
    // /root/.bp-root path are in the collapsed details.
    // Expected behavior: the visible reason names the problem and where the
    // user may write, with no internal container path anywhere in the card.
    expect(primary).toContain("这个位置不能写");
    expect(primary).toContain("可以写到");
    expect(html).not.toContain("/root/.bp-root");
  });
});
