/**
 * Feedback case 04 — after a backend restart, reopening an old conversation
 * must still be usable; when it cannot be revived the user needs something to
 * act on.
 *
 * Current behavior: `restoreFromDisk` rebuilds the session from meta.json and
 * agents are spawned lazily on the next message, so a reopened conversation can
 * send and receive. A failed history read renders the retryable
 * `HistoryLoadNotice`. There is no restart-specific "could not revive this
 * conversation" copy; the test pins the generic retry fallback.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HistoryLoadNotice } from "../../packages/web/src/components/chat/PromptComposer";
import { translate } from "../../packages/web/src/i18n/translate";
import { mockAgentFactory } from "../../packages/runtime/src/agent-factory.js";
import { SessionManager } from "../../packages/runtime/src/session-manager.js";

async function waitFor(pred: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("feedback-case-04 reopen after backend restart", () => {
  it("reopens a persisted conversation and answers a new message", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "bp-feedback-reopen-"));
    try {
      const before = new SessionManager({
        dataRoot,
        persist: true,
        agentFactory: mockAgentFactory,
      });
      const session = await before.createSession({ title: "restart me" });
      const firstEvents: Array<{ type: string }> = [];
      before.subscribe(session.id, (event) => firstEvents.push(event as never));
      await before.sendMessage(session.id, "first turn");
      await waitFor(() => firstEvents.some((event) => event.type === "RUN_FINISHED"));
      before.shutdown();

      // A fresh process: no in-memory entry, only the persisted session.
      const after = new SessionManager({
        dataRoot,
        persist: true,
        agentFactory: mockAgentFactory,
      });
      await after.restoreFromDisk();
      expect(await after.ensureLoaded(session.id)).toBe(true);

      const events: Array<{ type: string; delta?: string }> = [];
      after.subscribe(session.id, (event) => events.push(event as never));
      const sent = await after.sendMessage(session.id, "after restart");
      expect(sent.accepted).toBe(true);
      await waitFor(() => events.some((event) => event.type === "RUN_FINISHED"));
      const reply = events
        .filter((event) => event.type === "TEXT_MESSAGE_CONTENT")
        .map((event) => event.delta ?? "")
        .join("");
      expect(reply).toContain("mock reply");
      expect(events.some((event) => event.type === "RUN_ERROR")).toBe(false);
    } finally {
      await rm(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });

  it("offers a retry when the conversation's history cannot be revived", () => {
    const html = renderToStaticMarkup(
      <HistoryLoadNotice
        error="session not found"
        hasMessages={false}
        isRefreshingMessages={false}
        localMode={false}
        onRetry={() => {}}
        t={(key) => translate("zh-CN", key)}
        updateRequired={false}
      />,
    );
    expect(html).toContain("无法加载该对话的历史记录");
    expect(html).toContain("重试");
  });
});
