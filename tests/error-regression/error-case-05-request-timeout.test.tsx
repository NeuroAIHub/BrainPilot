/**
 * Error case 05 — provider never answers.
 *
 * The run must stop within the bounded wait, publish "这次等太久" with a retry
 * path, and abort the SDK turn instead of leaving the UI spinning forever.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars) };
});

import { EventBus } from "../../packages/runtime/src/event-bus";
import { MasAgent, REQUEST_TIMEOUT_MESSAGE } from "../../packages/runtime/src/mas-agent";
import { renderBubble } from "./bubble";

describe("error-case-05 request timeout", () => {
  it("aborts a hung provider turn and shows a retryable 'too long' card", async () => {
    const bus = new EventBus();
    const captured: Array<{ type: string; code?: string; message?: string }> = [];
    bus.subscribe((event) => captured.push(event as never));

    let aborted = false;
    const session = {
      subscribe() { return () => {}; },
      prompt() { return new Promise<void>(() => {}); },
      async abort() { aborted = true; },
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "timeout-case",
      name: "Principal",
      role: "principal",
      session: session as never,
      bus,
      promptTimeoutMs: 30,
    });

    await agent.prompt("please answer");
    expect(aborted).toBe(true);

    const error = captured.find((event) => event.type === "RUN_ERROR") as
      | { code?: string; message?: string }
      | undefined;
    expect(error?.code).toBe("REQUEST_TIMEOUT");
    expect(error?.message).toBe(REQUEST_TIMEOUT_MESSAGE);
    expect(error?.message).toContain("这次等太久");

    const { primary } = renderBubble({
      level: "error",
      message: REQUEST_TIMEOUT_MESSAGE,
      terminal: true,
      recoverable: true,
    }, { failedPrompt: "please answer", onRetry: () => {} });
    expect(primary).toContain("这次等太久");
    expect(primary).toContain("重试");
    expect(primary).not.toMatch(/ECONN|stack|at \w+\./);
  });
});
