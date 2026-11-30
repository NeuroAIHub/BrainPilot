/**
 * Feedback case 08 — an attached file must reach the model context and be
 * visible on the sent message.
 *
 * Current behavior: the composer prepends `chat.upload.notice`
 * ("本次对话附件：{names}") to the prompt, the runtime forwards that text to the
 * model verbatim, and the user row renders it as part of the message body.
 * There is no separate attachment badge; the notice is the visible marker.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return {
    useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars),
  };
});

import { MessageStream } from "../../packages/web/src/components/chat/MessageStream";
import type { ChatMessage } from "../../packages/web/src/contracts/backend";
import { translate } from "../../packages/web/src/i18n/translate";
import { SessionManager } from "../../packages/runtime/src/session-manager.js";

async function waitFor(pred: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("feedback-case-08 attachment context", () => {
  it("puts the attachment list into the model input and keeps it on the message", async () => {
    const notice = translate("zh-CN", "chat.upload.notice", { names: "eeg.nii, notes.md" });
    expect(notice).toContain("eeg.nii");
    expect(notice).toContain("notes.md");

    const prompts: string[] = [];
    const manager = new SessionManager({
      persist: false,
      agentFactory: async ({ sessionId }) => ({
        sessionId,
        get isStreaming() { return false; },
        subscribe() { return () => {}; },
        async prompt(text: string) {
          prompts.push(text);
        },
        async abort() {},
        dispose() {},
      }),
    });
    const session = await manager.createSession();
    const content = `${notice}\n\n请分析这个附件的通道分布。`;
    await manager.sendMessage(session.id, content);
    await waitFor(() => prompts.length > 0);

    // The model-visible prompt carries the attachment list/path.
    expect(prompts[0]).toContain("本次对话附件：eeg.nii, notes.md");

    const message: ChatMessage = {
      id: "user-attachment",
      role: "user",
      content,
      createdAt: "2026-11-30T10:00:00.000Z",
      agent: "user",
      kind: "text",
    };
    const html = renderToStaticMarkup(
      <MessageStream messages={[message]} showToolbarCount={false} />,
    );
    // The same marker is visible on the sent message row.
    expect(html).toContain("本次对话附件");
    expect(html).toContain("eeg.nii");
    expect(html).toContain("notes.md");
  });
});
