/**
 * Error case 02 — provider TPM / 429 rate limit.
 *
 * The card must say "请求太频繁，稍后再试" and offer Retry. The raw provider
 * JSON may live behind the technical-details fold, never in the bubble body.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars) };
});

import { classifyProviderFailure } from "../../packages/web/src/contexts/errorRecovery";
import { messages } from "../../packages/web/src/i18n/messages";
import { renderBubble } from "./bubble";

const raw = '429 {"error":{"message":"rate limit exceeded","type":"tokens_per_minute","request_id":"req-tpm-1"}}';

describe("error-case-02 TPM rate limit", () => {
  it("shows a friendly rate-limit card with retry and no raw JSON in the body", () => {
    const view = {
      level: "error" as const,
      message: "provider rejected",
      details: raw,
      terminal: true,
      recoverable: true,
    };
    expect(classifyProviderFailure(view)).toBe("rateLimit");

    const { html, primary } = renderBubble(view, {
      failedPrompt: "summarize this",
      onRetry: () => {},
    });

    expect(primary).toContain("请求过于频繁");
    expect(primary).toContain(messages["zh-CN"]["chat.errorRecovery.retry"]);
    expect(primary).not.toContain('{"error"');
    expect(primary).not.toContain("request_id");
    // Raw provider payload is still available, but only in the fold.
    expect(html).toContain("req-tpm-1");
    expect(html.indexOf("req-tpm-1")).toBeGreaterThan(html.indexOf("<details"));
  });
});
