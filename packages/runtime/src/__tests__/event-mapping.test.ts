import { describe, it, expect } from "vitest";
import {
  CUSTOM_EVENT,
  DomainResourceUsageValueSchema,
  parseEvent,
  type AgUiEvent,
} from "@brainpilot/protocol";
import { EventBus } from "../event-bus.js";
import { RealAgentSession } from "../agent-factory.js";
import { MasAgent } from "../mas-agent.js";
import { MockAgentSession } from "../mock-agent.js";
import { ev } from "../events.js";
import type { IAgentSession, PiAgentEvent } from "../types.js";

/**
 * Event mapping: drive a MasAgent over the MockAgentSession (which emits real
 * Pi-shaped events) and assert every produced AG-UI event is protocol-valid
 * (via parseEvent) and that the expected types appear in order.
 */
describe("event mapping (Pi -> AG-UI via parseEvent)", () => {
  // Pi 1.7.0 rebuilds every provider request from
  // SessionManager.buildSessionProjection() inside AgentSession.prepareRequest, so
  // this stub only owns the canonical leaf. The resulting request projection being
  // clean (no leaked interrupted turn) is covered with a real AgentSession by
  // rollback-interrupted-turn.test.ts.
  it("branches real Pi context back before an interrupted top-level turn", async () => {
    let leaf: string | null = "completed-turn";
    let streaming = false;
    let releasePrompt!: () => void;
    const branches: string[] = [];
    const promptLeaves: Array<string | null> = [];
    let promptCount = 0;
    const piSession = {
      sessionId: "rollback-interrupted-turn",
      get isStreaming() { return streaming; },
      sessionManager: {
        getLeafId: () => leaf,
        branch: (entryId: string) => { branches.push(entryId); leaf = entryId; },
        resetLeaf: () => { leaf = null; },
      },
      subscribe: () => () => {},
      prompt: () => {
        promptLeaves.push(leaf);
        promptCount += 1;
        if (promptCount > 1) return Promise.resolve();
        streaming = true;
        leaf = "partial-tool-turn";
        return new Promise<void>((resolve) => {
          releasePrompt = () => { streaming = false; resolve(); };
        });
      },
      setThinkingLevel: () => {},
      abort: async () => releasePrompt(),
      clearQueue: () => ({}),
      dispose: () => {},
    };
    const session = new RealAgentSession(piSession, new Map());
    const agent = new MasAgent({
      sessionId: piSession.sessionId,
      name: "principal",
      role: "principal",
      session,
      bus: new EventBus(),
    });

    const interrupted = agent.prompt("obsolete work with tools");
    await agent.abort();
    await interrupted;
    await agent.prompt("only answer recovered");

    expect(branches).toEqual(["completed-turn"]);
    expect(promptLeaves).toEqual(["completed-turn", "completed-turn"]);
  });

  it("clears SDK follow-up queues on both sides of abort settlement", async () => {
    const bus = new EventBus();
    let releasePrompt!: () => void;
    let streaming = false;
    let clears = 0;
    const session: IAgentSession = {
      sessionId: "clear-follow-ups",
      subscribe: () => () => {},
      prompt: () => {
        streaming = true;
        return new Promise<void>((resolve) => {
          releasePrompt = () => { streaming = false; resolve(); };
        });
      },
      abort: async () => releasePrompt(),
      clearQueue: () => { clears += 1; },
      dispose: () => {},
      get isStreaming() { return streaming; },
    };
    const agent = new MasAgent({ sessionId: session.sessionId, name: "principal", role: "principal", session, bus });
    const run = agent.prompt("work");
    await agent.abort();
    await run;
    expect(clears).toBe(2);
  });

  it("assigns a unique stable transport identity to each emitted event", () => {
    const first = ev.textMessageContent(
      { sessionId: "identity", agentName: "principal" },
      "message-1",
      "same",
    ) as AgUiEvent & { _event_id?: string };
    const second = ev.textMessageContent(
      { sessionId: "identity", agentName: "principal" },
      "message-1",
      "same",
    ) as AgUiEvent & { _event_id?: string };

    expect(parseEvent(first)._event_id).toBe(first._event_id);
    expect(first._event_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(second._event_id).not.toBe(first._event_id);
  });

  it("keeps each terminal event bound to its originating run", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    const pending: Array<() => void> = [];
    const session: IAgentSession = {
      sessionId: "overlap",
      subscribe: () => () => {},
      prompt: () => new Promise<void>((resolve) => pending.push(resolve)),
      abort: async () => {},
      dispose: () => {},
      get isStreaming() { return pending.length > 0; },
    };
    const agent = new MasAgent({ sessionId: "overlap", name: "principal", role: "principal", session, bus });

    const first = agent.prompt("first");
    const second = agent.prompt("second");
    const started = captured
      .filter((event) => event.type === "RUN_STARTED")
      .map((event) => (event as { run_id: string }).run_id);
    expect(started).toHaveLength(2);

    pending[0]!();
    await first;
    expect(agent.state().activeRunId).toBe(started[1]);
    pending[1]!();
    await second;

    const finished = captured
      .filter((event) => event.type === "RUN_FINISHED")
      .map((event) => (event as { run_id: string }).run_id);
    expect(finished).toEqual(started);
    for (const event of captured.filter((item) => item.type.startsWith("RUN_"))) {
      expect(() => parseEvent(event)).not.toThrow();
    }
  });

  it("maps a scripted run to valid AG-UI events", async () => {
    const bus = new EventBus({ persistPath: undefined });
    const captured: AgUiEvent[] = [];
    bus.subscribe((e) => captured.push(e));

    const session = new MockAgentSession({
      sessionId: "sess-1",
      agentName: "principal",
      systemTools: [],
      scriptText: "Hello world from the agent",
    });
    const agent = new MasAgent({
      sessionId: "sess-1",
      name: "principal",
      role: "principal",
      session,
      bus,
    });

    await agent.prompt("do something");

    // Every captured event must parse against the protocol union.
    for (const e of captured) {
      expect(() => parseEvent(e)).not.toThrow();
      // session_id must be injected.
      expect((e as { session_id?: string }).session_id).toBe("sess-1");
    }

    const types = captured.map((e) => e.type);
    expect(types).toContain("RUN_STARTED");
    expect(types).toContain("TEXT_MESSAGE_START");
    expect(types).toContain("TEXT_MESSAGE_CONTENT");
    expect(types).toContain("TEXT_MESSAGE_END");
    expect(types).toContain("RUN_FINISHED");
    expect(types).toContain("agent_status_update");

    // Reconstruct streamed text from TEXT_MESSAGE_CONTENT deltas.
    const text = captured
      .filter((e) => e.type === "TEXT_MESSAGE_CONTENT")
      .map((e) => (e as { delta: string }).delta)
      .join("");
    expect(text).toBe("Hello world from the agent");
  });

  it("maps a tool execution to TOOL_CALL_* events", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((e) => captured.push(e));

    let executed = false;
    const session = new MockAgentSession({
      sessionId: "sess-2",
      agentName: "principal",
      systemTools: [
        {
          name: "ping",
          description: "ping",
          parameters: { type: "object", properties: {} },
          execute: async () => {
            executed = true;
            return { content: [{ type: "text", text: "pong" }] };
          },
        },
      ],
    });
    const agent = new MasAgent({ sessionId: "sess-2", name: "principal", role: "principal", session, bus });
    await agent.prompt("call it [[tool:ping {}]]");

    expect(executed).toBe(true);
    for (const e of captured) expect(() => parseEvent(e)).not.toThrow();
    const types = captured.map((e) => e.type);
    expect(types).toContain("TOOL_CALL_START");
    expect(types).toContain("TOOL_CALL_END");
    expect(types).toContain("TOOL_CALL_RESULT");
    const result = captured.find((e) => e.type === "TOOL_CALL_RESULT") as { content: string };
    expect(result.content).toBe("pong");
    const end = captured.find((e) => e.type === "TOOL_CALL_END") as {
      status: string; duration_ms: number;
    };
    expect(end.status).toBe("completed");
    expect(end.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it("coalesces local bash interruption and lets the same turn continue", async () => {
    class ControlledSession implements IAgentSession {
      readonly sessionId = "local-bash";
      readonly listeners = new Set<(event: PiAgentEvent) => void>();
      interruptCount = 0;
      private settle!: () => void;
      subscribe(listener: (event: PiAgentEvent) => void) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      }
      private emit(event: PiAgentEvent) { for (const listener of this.listeners) listener(event); }
      prompt(): Promise<void> {
        this.emit({ type: "agent_start" });
        this.emit({ type: "tool_execution_start", toolCallId: "bash-1", toolName: "bash", args: { command: "sleep 60" } });
        return new Promise<void>((resolve) => { this.settle = resolve; });
      }
      interruptTool(id: string): boolean {
        if (id !== "bash-1" || this.interruptCount > 0) return false;
        this.interruptCount += 1;
        queueMicrotask(() => {
          this.emit({ type: "tool_execution_end", toolCallId: id, toolName: "bash", result: "Command interrupted", isError: true });
          this.emit({ type: "message_start", message: { role: "assistant", content: [] } });
          this.emit({ type: "message_update", message: { role: "assistant", content: [] }, assistantMessageEvent: { type: "text_delta", delta: "Stopped the script." } });
          this.emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Stopped the script." }] } });
          this.emit({ type: "agent_end", messages: [] });
          this.settle();
        });
        return true;
      }
      abort() { return Promise.resolve(); }
      dispose() {}
      get isStreaming() { return true; }
    }

    const bus = new EventBus();
    const events: AgUiEvent[] = [];
    bus.subscribe((event) => events.push(event));
    const session = new ControlledSession();
    const agent = new MasAgent({ sessionId: session.sessionId, name: "principal", role: "principal", session, bus });
    const run = agent.prompt("run it");
    const [first, second] = await Promise.all([
      agent.interruptTool("bash-1"),
      agent.interruptTool("bash-1"),
    ]);
    await run;

    expect(first).toEqual({ interrupted: true });
    expect(second).toEqual({ interrupted: true });
    expect(session.interruptCount).toBe(1);
    const ends = events.filter((event) => event.type === "TOOL_CALL_END") as Array<Record<string, unknown>>;
    const results = events.filter((event) => event.type === "TOOL_CALL_RESULT") as Array<Record<string, unknown>>;
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ status: "interrupted", reason: "user_requested" });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ message_id: "tool-result:bash-1", is_error: true, content: "Command interrupted by user" });
    expect(events.some((event) => event.type === "TEXT_MESSAGE_CONTENT")).toBe(true);
  });

  it("emits content-free domain tool, skill search, and successful skill load events", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    const okTool = (name: string) => ({
      name,
      description: name,
      parameters: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text" as const, text: "resource body" }] }),
    });
    const session = new MockAgentSession({
      sessionId: "resource-session",
      agentName: "principal",
      systemTools: [
        okTool("get_domain_knowledge_local"),
        okTool("skill_search"),
        okTool("read"),
      ],
    });
    const agent = new MasAgent({
      sessionId: "resource-session",
      name: "principal",
      role: "principal",
      session,
      bus,
    });
    await agent.prompt('[[tool:get_domain_knowledge_local {"query":"private query"}]]');
    await agent.prompt('[[tool:skill_search {"mode":"query","keywords":"private keywords"}]]');
    await agent.prompt('[[tool:skill_search {"mode":"query","skill_name":"fmri-analysis"}]]');
    await agent.prompt('[[tool:read {"path":"/skills/place-cell/SKILL.md"}]]');

    const usage = captured
      .filter((event) => event.type === "CUSTOM" && (event as { name?: string }).name === CUSTOM_EVENT.DOMAIN_RESOURCE_USAGE)
      .map((event) => DomainResourceUsageValueSchema.parse((event as { value?: unknown }).value));
    expect(usage.map((value) => value.kind)).toEqual([
      "domain_tool_call",
      "skill_search",
      "skill_load",
      "skill_load",
    ]);
    expect(usage[2]).toMatchObject({ skillName: "fmri-analysis", source: "router" });
    expect(usage[3]).toMatchObject({ skillName: "place-cell", source: "builtin_read" });
    expect(JSON.stringify(usage)).not.toContain("private query");
    expect(JSON.stringify(usage)).not.toContain("private keywords");
    expect(JSON.stringify(usage)).not.toContain("resource body");
  });

  describe("ev.userInputRequest", () => {
    it("builds a valid user_input_request event", () => {
      const e = ev.userInputRequest(
        { sessionId: "s1", runId: "run_1" },
        {
          request_id: "req_1",
          agent: "principal",
          question: "Pick one",
          options: ["a", "b"],
          allow_free_text: true,
          timeout_sec: 300,
        },
      );
      const parsed = parseEvent(e); // throws if invalid against the protocol union
      expect(parsed.type).toBe("user_input_request");
      expect((parsed as any).request_id).toBe("req_1");
      expect((parsed as any).question).toBe("Pick one");
      expect((parsed as any).options).toEqual(["a", "b"]);
      expect((parsed as any).timeout_sec).toBe(300);
      expect((parsed as any).session_id).toBe("s1");
    });
  });

  it("builds a valid user_input_cancelled terminal event", () => {
    const event = ev.userInputCancelled(
      { sessionId: "s1", runId: "run_1" },
      { request_id: "req_1", reason: "interrupted" },
    );
    const parsed = parseEvent(event);
    expect(parsed.type).toBe("user_input_cancelled");
    expect((parsed as any).request_id).toBe("req_1");
    expect((parsed as any).reason).toBe("interrupted");
  });

  it("maps auto_retry failure to a system_message and error status", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((e) => captured.push(e));
    const session = new MockAgentSession({ sessionId: "s3", agentName: "librarian", systemTools: [] });
    const agent = new MasAgent({ sessionId: "s3", name: "librarian", role: "expert", session, bus });

    await agent.prompt("trigger [[error]]");

    for (const e of captured) expect(() => parseEvent(e)).not.toThrow();
    const sys = captured.filter((e) => e.type === "system_message");
    expect(sys.length).toBeGreaterThan(0);
    expect(sys.at(-1)).toMatchObject({ terminal: true });
    expect(String((sys.at(-1) as { id?: string }).id)).toContain("run-error:s3:");
    expect(agent.status).toBe("error");
  });

  it("keeps transient retry attempts out of error bubbles and exposes live retry state", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((e) => captured.push(e));
    let listener: ((event: any) => void) | undefined;
    const session = {
      sessionId: "s-retry",
      isStreaming: false,
      subscribe(next: (event: any) => void) {
        listener = next;
        return () => {};
      },
      async prompt() {
        listener?.({ type: "message_start", message: { role: "assistant", content: [] } });
        listener?.({
          type: "message_end",
          message: { role: "assistant", content: [], stopReason: "error", errorMessage: "503 unavailable" },
        });
        listener?.({
          type: "auto_retry_start",
          attempt: 1,
          maxAttempts: 5,
          delayMs: 2_000,
          errorMessage: "503 unavailable",
        });
        listener?.({ type: "message_start", message: { role: "assistant", content: [] } });
        listener?.({
          type: "message_update",
          message: { role: "assistant", content: [] },
          assistantMessageEvent: { type: "text_delta", delta: "recovered" },
        });
        listener?.({
          type: "message_end",
          message: { role: "assistant", content: [{ type: "text", text: "recovered" }], stopReason: "stop" },
        });
        listener?.({ type: "auto_retry_end", success: true, attempt: 1 });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "s-retry",
      name: "principal",
      role: "principal",
      session,
      bus,
    });

    await agent.prompt("hello");

    for (const event of captured) expect(() => parseEvent(event)).not.toThrow();
    const retry = captured.find(
      (event) =>
        event.type === "agent_status_update" &&
        (event as unknown as { retry?: { attempt: number } }).retry?.attempt === 1,
    );
    expect(retry).toBeDefined();
    expect(
      captured.filter(
        (event) => event.type === "system_message" && (event as any).level === "error",
      ),
    ).toHaveLength(0);
    expect(agent.status).toBe("idle");
  });

  // Pi's compaction lifecycle used to be silently suppressed. It now surfaces on
  // the AG-UI CUSTOM channel (name:"compaction") + a friendly system_message so
  // clients see auto-compaction rather than a mid-run context reset.
  describe("compaction translation", () => {
    // Drive a MasAgent with a minimal fake Pi session that replays scripted events.
    async function driveCompaction(events: unknown[]): Promise<AgUiEvent[]> {
      const bus = new EventBus();
      const captured: AgUiEvent[] = [];
      bus.subscribe((e) => captured.push(e));
      let listener: ((e: unknown) => void) | undefined;
      const session = {
        subscribe(l: (e: unknown) => void) {
          listener = l;
          return () => {};
        },
        async prompt() {
          for (const e of events) listener?.(e);
        },
        async abort() {},
        dispose() {},
      };
      const agent = new MasAgent({
        sessionId: "s-compact",
        name: "principal",
        role: "principal",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        session: session as any,
        bus,
      });
      await agent.prompt("go");
      for (const e of captured) expect(() => parseEvent(e)).not.toThrow();
      return captured;
    }

    it("success path → 2 CUSTOM(name=compaction) + 2 info system_messages", async () => {
      const captured = await driveCompaction([
        { type: "compaction_start", reason: "threshold" },
        {
          type: "compaction_end",
          reason: "threshold",
          aborted: false,
          willRetry: false,
          result: { tokensBefore: 195000, estimatedTokensAfter: 24000, firstKeptEntryId: "u_42" },
        },
      ]);
      const customs = captured.filter(
        (e) => e.type === "CUSTOM" && (e as { name?: string }).name === "compaction",
      ) as Array<{ value: Record<string, unknown> }>;
      expect(customs).toHaveLength(2);
      expect(customs[0].value).toMatchObject({ op: "start", reason: "threshold" });
      expect(customs[1].value).toMatchObject({
        op: "end",
        reason: "threshold",
        aborted: false,
        willRetry: false,
        tokensBefore: 195000,
        estimatedTokensAfter: 24000,
        firstKeptEntryId: "u_42",
      });
      const sys = captured.filter((e) => e.type === "system_message") as Array<{
        level: string;
        message: string;
        details?: string;
      }>;
      expect(sys.some((s) => s.level === "info" && /整理对话中/.test(s.message))).toBe(true);
      expect(sys.some((s) => s.level === "info" && /已整理/.test(s.message))).toBe(true);
      for (const s of sys) {
        expect(s.message).not.toMatch(/token|Agent|principal|上下文/);
      }
      expect(sys.some((s) => s.details?.includes("195,000") && s.details?.includes("24,000"))).toBe(true);
    });

    it("failure path → warning system_message with provider detail", async () => {
      const captured = await driveCompaction([
        { type: "compaction_start", reason: "overflow" },
        {
          type: "compaction_end",
          reason: "overflow",
          aborted: false,
          willRetry: false,
          errorMessage: "provider 429 during summarization",
        },
      ]);
      const warn = captured.find(
        (e) => e.type === "system_message" && (e as { level?: string }).level === "warning",
      ) as { message: string; details?: string } | undefined;
      expect(warn?.message).toMatch(/整理失败/);
      expect(warn?.details).toContain("provider 429");
    });
  });

  // #63: a provider/HTTP failure surfaces as a finalized assistant message with
  // stopReason "error" (Pi does NOT throw). The runtime must turn that into a
  // visible error, not an empty assistant bubble + RUN_FINISHED.
  it("surfaces a stopReason:error message as a visible error (#63)", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((e) => captured.push(e));

    // Minimal fake Pi session that emits an errored assistant message.
    let listener: ((e: unknown) => void) | undefined;
    const session = {
      subscribe(l: (e: unknown) => void) {
        listener = l;
        return () => {};
      },
      async prompt() {
        listener?.({ type: "message_start", message: { role: "assistant" } });
        listener?.({
          type: "message_end",
          message: { role: "assistant", stopReason: "error", errorMessage: "Azure OpenAI API error (404): no route" },
        });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "s4",
      name: "principal",
      role: "principal",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      session: session as any,
      bus,
    });

    await agent.prompt("hi");

    for (const e of captured) expect(() => parseEvent(e)).not.toThrow();
    const sys = captured.filter((e) => e.type === "system_message") as Array<{ level?: string; content?: string }>;
    expect(sys.some((e) => e.level === "error")).toBe(true);
    // The error detail (redacted product message) reaches the user, and the run
    // ends in error status rather than a silent empty reply.
    expect(agent.status).toBe("error");
    const types = captured.map((e) => e.type);
    expect(types).toContain("TEXT_MESSAGE_END"); // bubble still closed cleanly
    expect(types).toContain("RUN_ERROR");
    expect(types).not.toContain("RUN_FINISHED");
    const runError = captured.find((e) => e.type === "RUN_ERROR") as { message?: string } | undefined;
    expect(runError?.message).toMatch(/404.*no route/i);
  });

  it("continues the same run once after stopReason:length", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));

    let listener: ((event: unknown) => void) | undefined;
    const prompts: string[] = [];
    const session = {
      subscribe(next: (event: unknown) => void) {
        listener = next;
        return () => {};
      },
      async prompt(text: string) {
        prompts.push(text);
        const stopReason = prompts.length === 1 ? "length" : "stop";
        listener?.({ type: "message_start", message: { role: "assistant" } });
        listener?.({ type: "message_end", message: { role: "assistant", stopReason } });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "length-recovery",
      name: "Engineer",
      role: "expert",
      session: session as never,
      bus,
    });

    await agent.prompt("write the report");

    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/output token limit/i);
    expect(prompts[1]).toMatch(/smaller chunks/i);
    expect(captured.filter((event) => event.type === "RUN_STARTED")).toHaveLength(1);
    expect(captured.filter((event) => event.type === "RUN_FINISHED")).toHaveLength(1);
    expect(captured.some((event) => event.type === "RUN_ERROR")).toBe(false);
  });

  it("reports a rejected summary as the terminal cause without an output-limit retry", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    let listener: ((event: unknown) => void) | undefined;
    const prompts: string[] = [];
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt(text: string) {
        prompts.push(text);
        listener?.({ type: "message_end", message: { role: "assistant", stopReason: "length" } });
        listener?.({ type: "compaction_end", reason: "overflow", aborted: false, willRetry: false,
          errorMessage: 'Auto-compaction failed: 400 {"error":{"code":"data_inspection_failed"}}' });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "summary-rejected", name: "Engineer", role: "expert", session: session as never, bus,
    });

    await agent.prompt("write the report");
    expect(prompts).toEqual(["write the report"]);
    const error = captured.find((event) => event.type === "RUN_ERROR") as
      | { code?: string; message?: string }
      | undefined;
    expect(error).toMatchObject({ code: "CONTEXT_COMPACTION_SUMMARY_FAILED" });
    expect(error?.message).toContain("请求被拒绝（400）");
    expect(error?.message).not.toContain("data_inspection_failed");
    expect(agent.lastErrorKind).toBe("fatal");
  });

  it("keeps the compaction terminal code when the request guard fails before Pi emits a compaction event", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt() {
        listener?.({ type: "message_end", message: {
          role: "assistant", stopReason: "error",
          errorMessage: "Context compaction failed: model context window must exceed output budget",
        } });
      },
      async abort() {}, dispose() {},
    };
    const agent = new MasAgent({ sessionId: "budget-invalid", name: "Engineer", role: "expert",
      session: session as never, bus });
    await agent.prompt("write the report");
    expect(captured.find((event) => event.type === "RUN_ERROR"))
      .toMatchObject({ code: "CONTEXT_COMPACTION_FAILED" });
  });

  it.each([
    ["missing cut point",
      "Context compaction failed: [CONTEXT_COMPACTION_NO_CUT_POINT] the conversation is too short to summarize, but the request already exceeds the safe context budget",
      "CONTEXT_COMPACTION_NO_CUT_POINT"],
    ["upstream summary failure",
      "Context compaction failed: [CONTEXT_COMPACTION_SUMMARY_FAILED] Summary request failed: upstream 500",
      "CONTEXT_COMPACTION_SUMMARY_FAILED"],
  ])("keeps the distinct %s code on the terminal run error", async (_label, errorMessage, code) => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt() {
        listener?.({ type: "message_end", message: {
          role: "assistant", stopReason: "error", errorMessage,
        } });
      },
      async abort() {}, dispose() {},
    };
    const agent = new MasAgent({ sessionId: `code-${code}`, name: "Engineer", role: "expert",
      session: session as never, bus });
    await agent.prompt("write the report");
    expect(captured.find((event) => event.type === "RUN_ERROR"))
      .toMatchObject({ code });
  });

  it("treats an empty summary with a normal stop as a compaction failure", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt() {
        listener?.({ type: "compaction_end", reason: "threshold", aborted: false,
          willRetry: false, result: { summary: "   " } });
        listener?.({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
      },
      async abort() {}, dispose() {},
    };
    const agent = new MasAgent({ sessionId: "empty-summary", name: "Engineer", role: "expert",
      session: session as never, bus });
    await agent.prompt("continue");
    expect(captured.find((event) => event.type === "RUN_ERROR"))
      .toMatchObject({ code: "CONTEXT_COMPACTION_EMPTY_SUMMARY" });
  });  it("clears a held compaction failure if a later compaction succeeds in the same prompt", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));
    let listener: ((event: unknown) => void) | undefined;
    const session = {
      subscribe(next: (event: unknown) => void) { listener = next; return () => {}; },
      async prompt() {
        listener?.({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false,
          errorMessage: "transient summary failure" });
        listener?.({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false,
          result: { summary: "recovered" } });
        listener?.({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
      },
      async abort() {}, dispose() {},
    };
    const agent = new MasAgent({ sessionId: "summary-recovered", name: "Engineer", role: "expert",
      session: session as never, bus });
    await agent.prompt("continue");
    expect(captured.some((event) => event.type === "RUN_ERROR")).toBe(false);
    expect(captured.some((event) => event.type === "RUN_FINISHED")).toBe(true);
  });

  it("reports OUTPUT_LIMIT_EXCEEDED when the bounded recovery also reaches length", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));

    let listener: ((event: unknown) => void) | undefined;
    const prompts: string[] = [];
    const session = {
      subscribe(next: (event: unknown) => void) {
        listener = next;
        return () => {};
      },
      async prompt(text: string) {
        prompts.push(text);
        listener?.({ type: "message_start", message: { role: "assistant" } });
        listener?.({ type: "message_end", message: { role: "assistant", stopReason: "length" } });
      },
      async abort() {},
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "length-exhausted",
      name: "Engineer",
      role: "expert",
      session: session as never,
      bus,
    });

    await agent.prompt("write the report");

    expect(prompts).toHaveLength(2);
    expect(captured.some((event) => event.type === "RUN_FINISHED")).toBe(false);
    const errors = captured.filter((event) => event.type === "RUN_ERROR") as Array<{
      code?: string;
      message?: string;
    }>;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: "OUTPUT_LIMIT_EXCEEDED" });
    expect(errors[0]?.message).toMatch(/maximum output token limit/i);
  });

  it("does not start output-limit recovery after the run is aborted", async () => {
    const bus = new EventBus();
    const captured: AgUiEvent[] = [];
    bus.subscribe((event) => captured.push(event));

    let listener: ((event: unknown) => void) | undefined;
    let release!: () => void;
    const prompts: string[] = [];
    const session = {
      subscribe(next: (event: unknown) => void) {
        listener = next;
        return () => {};
      },
      prompt(text: string) {
        prompts.push(text);
        listener?.({ type: "message_start", message: { role: "assistant" } });
        listener?.({ type: "message_end", message: { role: "assistant", stopReason: "length" } });
        return new Promise<void>((resolve) => { release = resolve; });
      },
      async abort() { release(); },
      dispose() {},
    };
    const agent = new MasAgent({
      sessionId: "length-aborted",
      name: "Engineer",
      role: "expert",
      session: session as never,
      bus,
    });

    const running = agent.prompt("write the report");
    await agent.abort();
    await running;

    expect(prompts).toEqual(["write the report"]);
    expect(captured.some((event) => event.type === "RUN_ERROR")).toBe(false);
    expect(captured.filter((event) => event.type === "RUN_FINISHED")).toHaveLength(1);
  });
});
