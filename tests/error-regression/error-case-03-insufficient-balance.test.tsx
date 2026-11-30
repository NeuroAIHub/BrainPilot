/**
 * Error case 03 — provider returns insufficient balance / insufficient quota.
 *
 * The card must say "账户余额不足" and route to the model-service settings page
 * instead of showing a generic "run failed" message or the raw 402 JSON.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars) };
});

import { classifyProviderFailure } from "../../packages/web/src/contexts/errorRecovery";
import { renderBubble } from "./bubble";

const raw = '402 {"error":{"message":"insufficient balance","code":"insufficient_quota","request_id":"req-balance"}}';

describe("error-case-03 insufficient balance", () => {
  it("renders account-balance copy plus a provider-settings action", () => {
    const view = {
      level: "error" as const,
      message: "provider rejected",
      details: raw,
      terminal: true,
      recoverable: true,
    };
    expect(classifyProviderFailure(view)).toBe("balance");

    const { html, primary } = renderBubble(view, {
      failedPrompt: "run the job",
      onOpenProviderSettings: () => {},
    });

    expect(primary).toContain("账户余额不足");
    expect(primary).toContain("去模型服务");
    expect(primary).not.toContain('{"error"');
    expect(primary).not.toContain("req-balance");
  });
});
