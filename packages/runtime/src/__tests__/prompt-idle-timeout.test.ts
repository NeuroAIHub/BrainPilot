/**
 * Prompt idle-timeout (turn 20c).
 *
 * The old guard aborted every turn after a fixed 60 s wall clock, even while
 * the model was streaming text or a tool was running. These tests pin the new
 * contract: only silence from the agent is bounded, tool execution pauses the
 * clock, and the env override controls the window.
 *
 * All timing is fake; no network or real SDK is involved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../event-bus.js";
import { MasAgent, REQUEST_TIMEOUT_MESSAGE } from "../mas-agent.js";
import type { IAgentSession, PiAgentEvent } from "../types.js";

const DEFAULT_IDLE_MS = 180_000;

interface Harness {
  session: IAgentSession;
  bus: EventBus;
  events: Array<{ type: string; code?: string; message?: string }>;
  abort: ReturnType<typeof vi.fn>;
  emit: (event: PiAgentEvent) => void;
  finish: () => void;
}

function harness(): Harness {
  let listener: ((event: PiAgentEvent) => void) | undefined;
  let resolvePrompt: (() => void) | undefined;
  const abort = vi.fn(async () => {});
  const session: IAgentSession = {
    sessionId: "idle-timeout",
    get isStreaming() {
      return resolvePrompt !== undefined;
    },
    subscribe(fn) {
      listener = fn;
      return () => {
        listener = undefined;
      };
    },
    prompt() {
      return new Promise<void>((resolve) => {
        resolvePrompt = resolve;
      });
    },
    setThinkingLevel() {},
    abort,
    dispose() {},
  };
  const bus = new EventBus();
  const events: Array<{ type: string; code?: string; message?: string }> = [];
  bus.subscribe((event) => events.push(event as never));
  return {
    session,
    bus,
    events,
    abort,
    emit: (event) => listener?.(event),
    finish: () => resolvePrompt?.(),
  };
}

function textDelta(delta = "x"): PiAgentEvent {
  return {
    type: "message_update",
    message: { role: "assistant", content: [] },
    assistantMessageEvent: { type: "text_delta", delta },
  };
}

function toolStart(toolCallId: string, toolName = "bash"): PiAgentEvent {
  return { type: "tool_execution_start", toolCallId, toolName, args: {} };
}

function toolEnd(toolCallId: string, toolName = "bash"): PiAgentEvent {
  return {
    type: "tool_execution_end",
    toolCallId,
    toolName,
    result: "ok",
    isError: false,
  };
}

function makeAgent(h: Harness): MasAgent {
  return new MasAgent({
    sessionId: h.session.sessionId,
    name: "principal",
    role: "principal",
    session: h.session,
    bus: h.bus,
  });
}

function runError(h: Harness): { code?: string; message?: string } | undefined {
  return h.events.find((event) => event.type === "RUN_ERROR") as
    | { code?: string; message?: string }
    | undefined;
}

describe("prompt idle timeout", () => {
  const originalEnv = process.env.BP_PROMPT_IDLE_TIMEOUT_MS;

  beforeEach(() => {
    vi.useFakeTimers();
    delete process.env.BP_PROMPT_IDLE_TIMEOUT_MS;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalEnv === undefined) delete process.env.BP_PROMPT_IDLE_TIMEOUT_MS;
    else process.env.BP_PROMPT_IDLE_TIMEOUT_MS = originalEnv;
  });

  it("keeps a 10-minute turn alive when text arrives every 20 seconds", async () => {
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("long answer");
    await vi.advanceTimersByTimeAsync(0);

    for (let elapsed = 0; elapsed < 600_000; elapsed += 20_000) {
      await vi.advanceTimersByTimeAsync(20_000);
      h.emit(textDelta(`chunk-${elapsed}`));
    }
    h.finish();
    await run;

    expect(runError(h)).toBeUndefined();
    expect(h.events.some((event) => event.type === "RUN_FINISHED")).toBe(true);
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("does not time out while a tool runs silently for 15 minutes", async () => {
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("run the analysis");
    await vi.advanceTimersByTimeAsync(0);

    h.emit(toolStart("tool-1"));
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(runError(h)).toBeUndefined();

    h.emit(toolEnd("tool-1"));
    h.emit(textDelta("tool finished, continuing"));
    h.finish();
    await run;

    expect(runError(h)).toBeUndefined();
    expect(h.events.some((event) => event.type === "RUN_FINISHED")).toBe(true);
    expect(h.abort).not.toHaveBeenCalled();
  });

  it("starts the idle window when the last parallel tool ends", async () => {
    process.env.BP_PROMPT_IDLE_TIMEOUT_MS = "60000";
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("two tools");
    await vi.advanceTimersByTimeAsync(0);

    h.emit(toolStart("tool-a"));
    h.emit(toolStart("tool-b"));
    await vi.advanceTimersByTimeAsync(900_000);

    // One tool finishing must NOT resume the clock while the other runs.
    h.emit(toolEnd("tool-a"));
    await vi.advanceTimersByTimeAsync(900_000);
    expect(runError(h)).toBeUndefined();

    h.emit(toolEnd("tool-b"));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(runError(h)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(runError(h)?.code).toBe("REQUEST_TIMEOUT");
    expect(runError(h)?.message).toBe(REQUEST_TIMEOUT_MESSAGE);
    expect(h.abort).toHaveBeenCalledTimes(1);
  });

  it("times out a provider that never answers after the default idle window", async () => {
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("no answer");

    await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_MS - 1);
    expect(runError(h)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    await run;

    expect(runError(h)?.code).toBe("REQUEST_TIMEOUT");
    expect(runError(h)?.message).toBe(REQUEST_TIMEOUT_MESSAGE);
    expect(h.abort).toHaveBeenCalledTimes(1);
  });

  it("honours BP_PROMPT_IDLE_TIMEOUT_MS=0 by never timing out", async () => {
    process.env.BP_PROMPT_IDLE_TIMEOUT_MS = "0";
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("disabled guard");

    await vi.advanceTimersByTimeAsync(10 * 60 * 60_000);
    expect(runError(h)).toBeUndefined();
    expect(h.abort).not.toHaveBeenCalled();

    h.finish();
    await run;
    expect(h.events.some((event) => event.type === "RUN_FINISHED")).toBe(true);
  });

  it("honours BP_PROMPT_IDLE_TIMEOUT_MS=5000", async () => {
    process.env.BP_PROMPT_IDLE_TIMEOUT_MS = "5000";
    const h = harness();
    const agent = makeAgent(h);
    const run = agent.prompt("five second guard");

    await vi.advanceTimersByTimeAsync(4_999);
    expect(runError(h)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(runError(h)?.code).toBe("REQUEST_TIMEOUT");
    expect(h.abort).toHaveBeenCalledTimes(1);
  });

  it("falls back to the default and warns once on BP_PROMPT_IDLE_TIMEOUT_MS=abc", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.BP_PROMPT_IDLE_TIMEOUT_MS = "abc";
    const h = harness();
    const agent = makeAgent(h);
    expect(warn).toHaveBeenCalledTimes(1);

    const run = agent.prompt("invalid env");
    await vi.advanceTimersByTimeAsync(DEFAULT_IDLE_MS - 1);
    expect(runError(h)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(runError(h)?.code).toBe("REQUEST_TIMEOUT");
    expect(h.abort).toHaveBeenCalledTimes(1);
  });
});
