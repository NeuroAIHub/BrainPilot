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

  it("still shows a waiting line after 15 seconds with no model event", () => {
    // After the POST is accepted the composer keeps one informational line
    // until a model event (or another dismissal condition) arrives.
    const justSent = resolveComposerStatus({
      ...base,
      canSend: true,
      awaitingFirstEvent: true,
      silentForMs: 0,
    });
    expect(hintText(justSent)).toContain("已发送");
    expect(hintText(justSent)).toContain("等模型回应");
    expect(hintText(justSent)).not.toContain("模型还没回应");

    const silent = resolveComposerStatus({
      ...base,
      canSend: true,
      awaitingFirstEvent: true,
      silentForMs: 15_000,
    });
    expect(hintText(silent)).toContain("模型还没回应");
    expect(hintText(silent)).toContain("还在等");
    expect(hintText(silent)).toContain("可以先停下");
  });
});
