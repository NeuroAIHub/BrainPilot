/**
 * Feedback case 02 — a sent message must look alive immediately, and a silent
 * model call must not leave the conversation blank.
 *
 * Current behavior: while the POST is in flight the composer footer says
 * "正在准备发送。" and a running agent says "X 正在工作". Once the POST is
 * accepted, `isSending` clears; if the model emits no event there is no
 * remaining waiting line.
 *
 * Expected behavior: within 2 seconds of sending there is a visible processing
 * state, and after 15 seconds without any model event the same area still says
 * it is waiting. The 15-second half is recorded as `it.fails`.
 */
import { describe, expect, it } from "vitest";
import { resolveComposerStatus } from "../../packages/web/src/components/chat/composerStatus";
import { runningToastLabel } from "../../packages/web/src/contexts/runningToast";
import { translate } from "../../packages/web/src/i18n/translate";

const base = {
  runError: null,
  operationError: null,
  stagingError: null,
  providerLoadFailed: false,
  providerSelectionMissing: false,
  historyLoadFailed: false,
  canSend: false,
  draftModelUnavailable: false,
  sandboxRunning: true,
  isConnected: true,
};

function hintText(lines: ReturnType<typeof resolveComposerStatus>): string {
  return lines
    .filter((line) => line.tone === "hint")
    .map((line) => translate("zh-CN", line.messageKey))
    .join("\n");
}

describe("feedback-case-02 send feedback", () => {
  it("shows a visible processing line as soon as the send is in flight", () => {
    const lines = resolveComposerStatus(base);
    expect(lines).toEqual([
      { id: "blocked", tone: "hint", messageKey: "chat.status.preparing" },
    ]);
    expect(hintText(lines)).toMatch(/正在(准备发送|处理)/);

    const toast = runningToastLabel(["principal"]);
    expect(translate("zh-CN", toast.key, toast.vars)).toContain("正在工作");
  });

  it.fails("still shows a waiting line after 15 seconds with no model event", () => {
    // Current behavior: after the POST is accepted `canSend` is true again and
    // `resolveComposerStatus` returns no line at all; the optimistic user row
    // is not a running agent and no assistant row is streaming yet, so the
    // "正在工作" toast is not rendered either.
    // Expected behavior: an awaiting-first-event state keeps an explicit
    // waiting line visible until the first model event (or timeout) arrives.
    const lines = resolveComposerStatus({
      ...base,
      canSend: true,
      awaitingFirstEvent: true,
      silentForMs: 15_000,
    } as never);
    expect(hintText(lines)).toMatch(/等待|仍在|处理中/);
  });
});
