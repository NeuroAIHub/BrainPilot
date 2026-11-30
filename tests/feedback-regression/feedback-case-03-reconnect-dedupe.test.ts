/**
 * Feedback case 03 — a dropped event stream must say so, and reconnecting must
 * not duplicate the same message.
 *
 * Current behavior: the reducer already de-duplicates replayed stream deltas
 * and history rehydrate merges by id (#314), but a dropped SSE connection only
 * flips an internal status to `error`; the user sees the generic
 * "正在连接实时通道。" hint, never "连接断了，正在重连".
 *
 * Expected behavior: the disconnect is named, and after reconnect the transcript
 * still contains exactly one copy of the message. The duplicate half passes;
 * the copy half is recorded as `it.fails`.
 */
import { describe, expect, it } from "vitest";
import type { WebSocketEvent } from "../../packages/web/src/contracts/backend";
import { resolveComposerStatus } from "../../packages/web/src/components/chat/composerStatus";
import { reduceMessagesForEvent } from "../../packages/web/src/contexts/messageReducer";
import { mergeRehydratedMessages } from "../../packages/web/src/contexts/SessionContext";
import { translate } from "../../packages/web/src/i18n/translate";

describe("feedback-case-03 reconnect", () => {
  it("keeps one copy of a message when the same stream event is replayed", () => {
    const replay = {
      type: "TEXT_MESSAGE_CONTENT",
      messageId: "msg-reconnect",
      delta: "the answer",
      _eventId: "evt-reconnect",
      _ts: "2026-11-30T10:00:00.000Z",
    } as WebSocketEvent;

    let messages = reduceMessagesForEvent([], replay);
    // The SSE ring buffer replays the same event after reconnecting.
    messages = reduceMessagesForEvent(messages, replay);
    expect(messages.filter((message) => message.id === "msg-reconnect")).toHaveLength(1);
    expect(messages[0]!.content).toBe("the answer");

    // History rehydrate lands after the live tail and must merge, not append.
    const merged = mergeRehydratedMessages(messages, [{
      id: "msg-reconnect",
      role: "assistant",
      content: "the answer",
      createdAt: "2026-11-30T10:00:00.000Z",
    }]);
    expect(merged.filter((message) => message.id === "msg-reconnect")).toHaveLength(1);
  });

  it.fails("says 连接断了，正在重连 when the event stream drops", () => {
    const lines = resolveComposerStatus({
      runError: null,
      operationError: null,
      stagingError: null,
      providerLoadFailed: false,
      providerSelectionMissing: false,
      historyLoadFailed: false,
      canSend: false,
      draftModelUnavailable: false,
      sandboxRunning: true,
      // SSEConnectionStatus "error" after onerror; reconnect is scheduled.
      isConnected: false,
    });
    const text = lines
      .filter((line) => line.tone === "hint")
      .map((line) => translate("zh-CN", line.messageKey))
      .join("\n");

    // Current behavior: "正在连接实时通道。" (no explicit disconnect copy).
    // Expected behavior: name the break and the automatic reconnect.
    expect(text).toContain("连接断了");
    expect(text).toContain("正在重连");
  });
});
