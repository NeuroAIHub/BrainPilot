/**
 * Error case 04 — no model service configured.
 *
 * Sending must be blocked before an empty provider request, the composer must
 * explain "还没有模型服务" with a one-click Add Provider action, and the runtime
 * must never leak the SDK's /login + node_modules guidance.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars) };
});

import { normalizeAgentError } from "../../packages/runtime/src/agent-error";
import { resolveComposerProviderNotice } from "../../packages/web/src/components/chat/noProviderBanner";
import { resolveComposerCanSend } from "../../packages/web/src/components/chat/PromptComposer";
import { classifyProviderFailure } from "../../packages/web/src/contexts/errorRecovery";
import { renderBubble } from "./bubble";

const raw = [
  "No API key found for the selected model.",
  "",
  "Use /login to log into a provider via OAuth or API key. See:",
  "  /root/app/node_modules/@earendil-works/pi-coding-agent/docs/providers.md",
].join("\n");

describe("error-case-04 no model service", () => {
  it("blocks send, shows the Add Provider CTA, and renders no setup path", () => {
    const normalized = normalizeAgentError(raw);
    expect(normalized.message).toContain("还没有模型服务");
    expect(normalized.message).not.toMatch(/\/login|node_modules|\/root/);

    const notice = resolveComposerProviderNotice({
      list: { status: "ready", profiles: [], error: null },
      hasActiveProvider: false,
      hasSelectedModel: false,
      isPinnedSession: false,
      hasCta: true,
    });
    expect(notice.kind).toBe("add-provider");

    const canSend = resolveComposerCanSend({
      sandboxRunning: true,
      isSending: false,
      uploading: false,
      connectedOrDraft: true,
      draftModelUnavailable: false,
      isDraft: true,
      hasProviderSelection: false,
    });
    expect(canSend).toBe(false);

    const view = {
      level: "error" as const,
      message: normalized.message,
      terminal: true,
      recoverable: true,
    };
    expect(classifyProviderFailure(view)).toBe("noProvider");
    const { primary } = renderBubble(view, { onOpenProviderSettings: () => {} });
    expect(primary).toContain("还没有模型服务");
    expect(primary).toContain("去模型服务");
  });
});
