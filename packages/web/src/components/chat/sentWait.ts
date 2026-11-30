/**
 * "Sent — waiting for the model" bookkeeping.
 *
 * This state only decides whether the composer shows one informational line.
 * It deliberately has no timer that can touch the request: the 15-second copy
 * switch is a pure display threshold, and the real idle timeout stays in the
 * runtime (`BP_PROMPT_IDLE_TIMEOUT_MS`).
 */

export interface SentWaitState {
  /** Conversation the accepted send belongs to. */
  sessionId: string;
  /** Client timestamp (ms) of acceptance; used for the silent-for threshold. */
  startedAt: number;
  /** The optimistic user message id for this send. */
  userMessageId: string;
}

export type SentWaitEvent =
  | { type: "accepted"; sessionId: string; userMessageId: string; atMs: number }
  | { type: "model-event" }
  | { type: "turn-error" }
  | { type: "turn-ended"; atMs: number }
  | { type: "stopped" }
  | { type: "session-changed"; sessionId: string };

/**
 * Every listed dismissal condition is explicit so the composer cannot keep a
 * stale waiting line: the first model event, a turn error, the turn ending,
 * the user stopping, or switching to another conversation.
 */
export function reduceSentWait(
  state: SentWaitState | null,
  event: SentWaitEvent,
): SentWaitState | null {
  switch (event.type) {
    case "accepted":
      return {
        sessionId: event.sessionId,
        startedAt: event.atMs,
        userMessageId: event.userMessageId,
      };
    case "model-event":
    case "turn-error":
    case "stopped":
      return null;
    case "turn-ended":
      // A stale "ended" from before this send must not dismiss it.
      return state && event.atMs >= state.startedAt ? null : state;
    case "session-changed":
      return state && state.sessionId !== event.sessionId ? null : state;
  }
}
