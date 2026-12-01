import { describe, expect, it, vi } from "vitest";
import { estimateRequestTokens, installContextCompactionGuard } from "../context-compaction.js";
import { resolveCompactionSettings } from "../pi-provider.js";

const estimate = (message: { tokens?: number }) => message.tokens ?? 0;

function fakeSession(compaction: "success" | "error" | "abort" | "noevent" | "empty" = "success") {
  const listeners = new Set<(event: unknown) => void>();
  const emit = (event: unknown) => listeners.forEach((listener) => listener(event));
  let releaseAbort: (() => void) | undefined;
  const assistant = { role: "assistant", timestamp: 1, usage: { totalTokens: 240_000 } };
  const toolResult = { role: "toolResult", tokens: 10_000 };
  const session = {
    model: { contextWindow: 262_144, maxTokens: 32_768 },
    settingsManager: { getCompactionSettings: () => ({ enabled: true, reserveTokens: 16_384 }) },
    sessionManager: {
      getBranch: (): Array<{ type: string; timestamp?: string }> => [],
    },
    agent: {
      state: { messages: [assistant, toolResult] as unknown[] },
      transformContext: vi.fn(async (messages: unknown[], _signal?: AbortSignal) => messages),
      prepareNextTurnWithContext: vi.fn(async (turn: { context: { messages: unknown[] } }) => ({ context: turn.context })),
    },
    _runAutoCompaction: vi.fn(async () => {
      if (compaction === "success") {
        session.agent.state.messages = [
          { role: "compactionSummary", tokens: 8_000 },
          { role: "assistant", tokens: 100 },
          toolResult,
        ];
        emit({ type: "compaction_end", reason: "threshold", result: { summary: "short" } });
      } else if (compaction === "noevent") {
        // Pi's prepareCompaction() returned undefined: no compaction_end at all.
        return false;
      } else if (compaction === "empty") {
        session.agent.state.messages = [toolResult];
        emit({ type: "compaction_end", reason: "threshold", result: { summary: "   " } });
      } else {
        if (compaction === "abort") await new Promise<void>((resolve) => { releaseAbort = resolve; });
        emit({
          type: "compaction_end", reason: "threshold",
          ...(compaction === "error"
            ? { errorMessage: 'Auto-compaction failed: 400 {"error":"data_inspection_failed"}' }
            : { aborted: true }),
        });
      }
      return false;
    }),
    _checkCompaction: vi.fn(async () => true),
    _getSummarizationRequestAuth: vi.fn(async () => ({})),
    abortCompaction: vi.fn(() => { releaseAbort?.(); }),
    subscribe: (listener: (event: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return session;
}

describe("model-request context compaction", () => {
  it("counts trailing tool results against the last reported usage", () => {
    expect(estimateRequestTokens([
      { role: "assistant", timestamp: 1, usage: { totalTokens: 220_000 } },
      { role: "toolResult", tokens: 10_000 },
    ] as never[], estimate as never)).toBe(230_000);
  });

  it("compacts before another tool-loop model request and keeps the rebuilt context on later turns", async () => {
    const session = fakeSession();
    installContextCompactionGuard(session, estimate as never);
    const sent = await session.agent.transformContext(session.agent.state.messages);
    expect(session._runAutoCompaction).toHaveBeenCalledOnce();
    expect(sent).toEqual(session.agent.state.messages);
    expect(sent[0]).toMatchObject({ role: "compactionSummary" });
    const next = await session.agent.prepareNextTurnWithContext({
      context: { messages: [{ role: "assistant", tokens: 250_000 }] },
    });
    expect(next.context.messages).toEqual(session.agent.state.messages);
    await session.agent.transformContext(next.context.messages);
    expect(session._runAutoCompaction).toHaveBeenCalledOnce();
    const later = await session.agent.prepareNextTurnWithContext({
      context: { messages: [{ role: "custom", tokens: 5 }] },
    });
    expect(later.context.messages).toEqual([{ role: "custom", tokens: 5 }]);
  });

  it("raises a failed summary cause instead of sending the overfull prompt", async () => {
    const session = fakeSession("error");
    const providerContext = session.agent.transformContext;
    installContextCompactionGuard(session, estimate as never);
    const error = await session.agent.transformContext(session.agent.state.messages)
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONTEXT_COMPACTION_SUMMARY_FAILED" });
    expect((error as Error).message).toMatch(/400.*data_inspection_failed/);
    expect(providerContext).not.toHaveBeenCalled();
    expect(await session._checkCompaction({ errorMessage: "Context compaction failed: 400 data_inspection_failed" }))
      .toBe(false);
    expect(session._runAutoCompaction).toHaveBeenCalledOnce();
  });

  it("distinguishes a missing cut point (no compaction event) from an upstream summary failure", async () => {
    const noEvent = fakeSession("noevent");
    installContextCompactionGuard(noEvent, estimate as never);
    const noCutPoint = await noEvent.agent.transformContext(noEvent.agent.state.messages)
      .catch((cause: unknown) => cause);
    expect(noCutPoint).toMatchObject({ code: "CONTEXT_COMPACTION_NO_CUT_POINT" });
    expect((noCutPoint as Error).message).toMatch(/too short to summarize/i);

    const upstream = fakeSession("error");
    installContextCompactionGuard(upstream, estimate as never);
    const upstreamError = await upstream.agent.transformContext(upstream.agent.state.messages)
      .catch((cause: unknown) => cause);
    expect(upstreamError).toMatchObject({ code: "CONTEXT_COMPACTION_SUMMARY_FAILED" });
  });

  it("rejects an empty summary returned with a normal stop reason", async () => {
    const session = fakeSession("empty");
    installContextCompactionGuard(session, estimate as never);
    const error = await session.agent.transformContext(session.agent.state.messages)
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONTEXT_COMPACTION_EMPTY_SUMMARY" });
    expect((error as Error).message).toMatch(/empty summary/i);
  });

  it("links Stop to Pi's in-flight summary abort", async () => {
    const session = fakeSession("abort");
    installContextCompactionGuard(session, estimate as never);
    const controller = new AbortController();
    const pending = session.agent.transformContext(session.agent.state.messages, controller.signal);
    await vi.waitFor(() => expect(session._runAutoCompaction).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toThrow(/Aborted/);
    expect(session.abortCompaction).toHaveBeenCalledOnce();
  });

  it("skips a second auto compaction when Pi compacted at this boundary", async () => {
    const session = fakeSession();
    session.sessionManager.getBranch = () => [
      { type: "message", timestamp: "2026-01-01T00:00:00.000Z" },
      { type: "compaction", timestamp: "2026-01-01T00:00:01.000Z" },
    ];
    // A compaction timestamp sends estimateRequestTokens down its fallback branch,
    // so make the over-threshold estimate explicit on the state messages.
    session.agent.state.messages = [{ role: "user", tokens: 250_000 }];
    installContextCompactionGuard(session, estimate as never);
    const requestMessages = [{ role: "user", tokens: 200_000 }];
    const sent = await session.agent.transformContext(requestMessages as never);
    expect(session._runAutoCompaction).not.toHaveBeenCalled();
    expect(sent).toEqual(requestMessages);
  });

  it("still compacts when a message follows the last compaction", async () => {
    const session = fakeSession();
    session.sessionManager.getBranch = () => [
      { type: "compaction", timestamp: "2026-01-01T00:00:00.000Z" },
      { type: "message", timestamp: "2026-01-01T00:00:01.000Z" },
    ];
    session.agent.state.messages = [{ role: "user", tokens: 250_000 }];
    installContextCompactionGuard(session, estimate as never);
    await session.agent.transformContext(session.agent.state.messages as never);
    expect(session._runAutoCompaction).toHaveBeenCalledOnce();
  });
});

describe("small model context windows (A2)", () => {
  const MAX_TOKENS = 32_768;

  // fakeSession's 8k summary + 10k tool result would itself exceed the 32k
  // window's half-window budget. Use a compact summary so this fixture isolates
  // the reserve clamp rather than the post-compaction budget check.
  function smallWindowSession(window: number) {
    const session = fakeSession();
    const settings = resolveCompactionSettings(window)!;
    session.model = { contextWindow: window, maxTokens: MAX_TOKENS };
    session.settingsManager = {
      getCompactionSettings: () => ({ enabled: true, ...settings }),
    };
    const listeners = new Set<(event: unknown) => void>();
    session.subscribe = (listener: (event: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    session._runAutoCompaction = vi.fn(async () => {
      session.agent.state.messages = [
        { role: "compactionSummary", tokens: 4_096 },
        { role: "assistant", tokens: 100 },
        { role: "toolResult", tokens: 10_000 },
      ];
      listeners.forEach((listener) => listener({
        type: "compaction_end", reason: "threshold", result: { summary: "short" },
      }));
      return false;
    });
    return session;
  }

  // model.maxTokens is 32,768 in this fixture. The guard may reserve it for
  // output, but only up to the largest value that still leaves keepRecent
  // history below the trigger and system + keepRecent + summary headroom above
  // it. These are the resulting caps; the 32K case is the diagnostic window.
  it.each([
    ["32k", 32_768, 15_564],
    ["64k", 65_536, 19_321],
    ["128k", 131_072, 32_768],
  ])("caps a %s window's oversized maxTokens reserve at a feasible cut point", async (_label, window, expectedReserve) => {
    expect(expectedReserve).toBeLessThanOrEqual(Math.floor(window / 2));
    const session = smallWindowSession(window);
    const settings = session.settingsManager.getCompactionSettings();
    installContextCompactionGuard(session, estimate as never);

    const threshold = window - expectedReserve;
    // A cut point exists at the trigger: non-system history > keepRecent.
    expect(threshold).toBeGreaterThan(settings.keepRecentTokens ?? 0);
    session.agent.state.messages = [{ role: "user", tokens: threshold }];
    await expect(session.agent.transformContext(session.agent.state.messages))
      .resolves.toEqual(session.agent.state.messages);
    expect(session._runAutoCompaction).not.toHaveBeenCalled();

    session.agent.state.messages = [{ role: "user", tokens: threshold + 1 }];
    await expect(session.agent.transformContext(session.agent.state.messages)).resolves.toBeDefined();
    expect(session._runAutoCompaction).toHaveBeenCalledOnce();
  });
});

describe("Pi 1.7.0 usage invalidation by entry order (A4)", () => {
  type TestMessage = {
    role: string;
    tokens?: number;
    timestamp?: number;
    stopReason?: string;
    usage?: { totalTokens?: number };
  };
  type TestEntry = { id: string; type: string; timestamp?: string };
  type TestProjection = {
    messages: TestMessage[];
    entries: Array<{ sourceEntry: { id: string; type: string }; messages: TestMessage[] }>;
  };

  /**
   * Run the guard with `contextWindow - reserveTokens === threshold`, so a
   * single token of estimate difference changes the decision. maxTokens is 1
   * and reserve <= half the window, so the A2 clamp is inert here.
   */
  async function runAtThreshold(
    threshold: number,
    messages: TestMessage[],
    branch: TestEntry[] = [],
    projection?: TestProjection,
  ) {
    const session = fakeSession() as any;
    session.model = { contextWindow: threshold * 2, maxTokens: 1 };
    session.settingsManager = {
      getCompactionSettings: () => ({ enabled: true, reserveTokens: threshold }),
    };
    const listeners = new Set<(event: unknown) => void>();
    session.subscribe = (listener: (event: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    session._runAutoCompaction = vi.fn(async () => {
      session.agent.state.messages = [{ role: "user", tokens: 10 }];
      listeners.forEach((listener) => listener({
        type: "compaction_end", reason: "threshold", result: { summary: "short" },
      }));
      return false;
    });
    session.sessionManager = {
      getBranch: () => branch,
      ...(projection ? { buildSessionProjection: () => projection } : {}),
    };
    session.agent.state.messages = messages;
    installContextCompactionGuard(session, estimate as never);
    const request = [{ role: "user", tokens: 5 }];
    await session.agent.transformContext(request as never);
    return session._runAutoCompaction as ReturnType<typeof vi.fn>;
  }

  // (a) Pi 1.7.0 trusts the last valid assistant usage when its source entry
  // comes after the latest compaction entry (compaction.js:98-169), even when
  // the message timestamp does not. The r2d A4 observation was 200 (Pi) vs 799
  // (guard full sum) for exactly this shape.
  it("(a) trusts a post-compaction usage whose timestamp is not newer than the compaction", async () => {
    const compactionSummary = { role: "compactionSummary", tokens: 800, timestamp: 1000 };
    const user = { role: "user", tokens: 50, timestamp: 900 };
    // Reported usage is 200; the timestamp is older than the compaction entry.
    const assistant = {
      role: "assistant", tokens: 0, timestamp: 800, stopReason: "stop",
      usage: { totalTokens: 200 },
    };
    const messages = [compactionSummary, user, assistant];
    const projection: TestProjection = {
      messages,
      entries: [
        { sourceEntry: { id: "c1", type: "compaction" }, messages: [compactionSummary] },
        { sourceEntry: { id: "m1", type: "message" }, messages: [user] },
        { sourceEntry: { id: "m2", type: "message" }, messages: [assistant] },
      ],
    };
    const branch: TestEntry[] = [
      { id: "c1", type: "compaction", timestamp: "2026-01-01T00:00:10.000Z" },
      { id: "m1", type: "message", timestamp: "2026-01-01T00:00:09.000Z" },
      { id: "m2", type: "message", timestamp: "2026-01-01T00:00:08.000Z" },
    ];
    // Pi = 200 (usage) + 0 trailing. Naive sum = 850.
    expect(await runAtThreshold(199, messages, branch, projection)).toHaveBeenCalledOnce();
    expect(await runAtThreshold(200, messages, branch, projection)).not.toHaveBeenCalled();
  });

  // (b) The usage is current; trailing messages are estimated on top of it,
  // matching estimateContextTokens() (compaction.js:110-135).
  it("(b) counts messages appended after the last assistant usage on top of its usage", async () => {
    const assistant = {
      role: "assistant", tokens: 0, timestamp: 800, stopReason: "stop",
      usage: { totalTokens: 200 },
    };
    // Pi = 200 usage + 120 trailing = 320; naive sum is only 170.
    const messages = [
      { role: "user", tokens: 50, timestamp: 700 },
      assistant,
      { role: "toolResult", tokens: 120, timestamp: 900 },
    ];
    expect(await runAtThreshold(319, messages)).toHaveBeenCalledOnce();
    expect(await runAtThreshold(320, messages)).not.toHaveBeenCalled();
  });

  // (c) With no assistant usage at all both rules fall back to summing every
  // message (compaction.js:112-123).
  it("(c) sums every message for a new session without usage", async () => {
    const messages = [
      { role: "system", tokens: 30 },
      { role: "user", tokens: 50 },
      { role: "assistant", tokens: 100, stopReason: "stop" },
    ];
    expect(await runAtThreshold(179, messages)).toHaveBeenCalledOnce();
    expect(await runAtThreshold(180, messages)).not.toHaveBeenCalled();
  });

  // Safety guard: a usage kept from before the compaction reports the old,
  // larger context and must not be trusted. Pi maps it to an entry before the
  // compaction and re-estimates from messages (compaction.js:150-168).
  it("(d) re-estimates when the kept usage predates the compaction entry", async () => {
    const compactionSummary = { role: "compactionSummary", tokens: 100, timestamp: 1000 };
    // Stale usage says 1000, but this message is before the compaction entry.
    const keptAssistant = {
      role: "assistant", tokens: 0, timestamp: 700, stopReason: "stop",
      usage: { totalTokens: 1000 },
    };
    const postCompaction = { role: "user", tokens: 10, timestamp: 1100 };
    const messages = [compactionSummary, keptAssistant, postCompaction];
    const projection: TestProjection = {
      messages,
      entries: [
        { sourceEntry: { id: "c1", type: "compaction" }, messages: [compactionSummary] },
        { sourceEntry: { id: "m1", type: "message" }, messages: [keptAssistant] },
        { sourceEntry: { id: "m2", type: "message" }, messages: [postCompaction] },
      ],
    };
    const branch: TestEntry[] = [
      { id: "m1", type: "message", timestamp: "2026-01-01T00:00:00.700Z" },
      { id: "c1", type: "compaction", timestamp: "2026-01-01T00:00:01.000Z" },
      { id: "m2", type: "message", timestamp: "2026-01-01T00:00:01.100Z" },
    ];
    // Full estimate = 100 + 0 + 10 = 110; trusting the stale usage would be 1000.
    expect(await runAtThreshold(109, messages, branch, projection)).toHaveBeenCalledOnce();
    expect(await runAtThreshold(110, messages, branch, projection)).not.toHaveBeenCalled();
  });
});

describe("post-compaction request growth (D-final-conversation)", () => {
  it("releases a request whose provider usage exceeds the trigger but whose rebuilt estimate fits", async () => {
    const session = fakeSession("success");
    session.model = { contextWindow: 32_768, maxTokens: 8_192 };
    session.settingsManager = {
      getCompactionSettings: () => ({ enabled: true, reserveTokens: 8_192, keepRecentTokens: 4_096 }),
    };
    const system = { role: "system", tokens: 10_915 };
    const summary = { role: "compactionSummary", tokens: 1_000 };
    const retained = { role: "assistant", tokens: 4_000 };
    const answerBeforeCompaction = { role: "user", tokens: 20 };
    // The provider reports the real CJK-heavy context, which is larger than the
    // character-based estimate that produced the compaction.
    const answerAfterCompaction = {
      role: "assistant", tokens: 0, stopReason: "stop", usage: { totalTokens: 28_840 },
    };
    const current = { role: "user", tokens: 20 };
    const messages = [
      system, summary, retained, answerBeforeCompaction, answerAfterCompaction, current,
    ];
    const branch = [
      { id: "c1", type: "compaction", timestamp: "2026-11-30T05:08:03.764Z" },
      { id: "m1", type: "message", timestamp: "2026-11-30T05:08:22.905Z" },
      { id: "m2", type: "message", timestamp: "2026-11-30T05:08:24.626Z" },
    ];
    const projection = {
      messages,
      entries: [
        { sourceEntry: { id: "c1", type: "compaction" }, messages: [summary] },
        { sourceEntry: { id: "m1", type: "message" }, messages: [retained, answerBeforeCompaction, answerAfterCompaction] },
        { sourceEntry: { id: "m2", type: "message" }, messages: [current] },
      ],
    };
    session.sessionManager = {
      getBranch: () => branch,
      buildSessionProjection: () => projection,
    };
    session.agent.state.messages = messages as never;
    installContextCompactionGuard(session, estimate as never);

    // Trusting the post-compaction usage (28,840 + 20) crosses the 24,576
    // trigger. The full estimate (15,955) fits, so a second compaction cannot
    // have a cut point and must not turn normal growth into a failed run.
    const sent = await session.agent.transformContext(messages as never);
    expect(session._runAutoCompaction).not.toHaveBeenCalled();
    expect(sent).toEqual(messages);
  });

  it("still reports no-cut-point when the rebuilt context itself exceeds the budget", async () => {
    const noEvent = fakeSession("noevent");
    noEvent.model = { contextWindow: 32_768, maxTokens: 8_192 };
    noEvent.settingsManager = {
      getCompactionSettings: () => ({ enabled: true, reserveTokens: 8_192, keepRecentTokens: 4_096 }),
    };
    const messages = [
      { role: "system", tokens: 10_915 },
      { role: "compactionSummary", tokens: 4_000 },
      { role: "user", tokens: 18_000 },
    ];
    noEvent.sessionManager = {
      getBranch: () => [
        { id: "c1", type: "compaction" },
        { id: "m1", type: "message" },
      ],
    };
    noEvent.agent.state.messages = messages as never;
    installContextCompactionGuard(noEvent, estimate as never);
    const error = await noEvent.agent.transformContext(messages as never)
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONTEXT_COMPACTION_NO_CUT_POINT" });
  });
});
