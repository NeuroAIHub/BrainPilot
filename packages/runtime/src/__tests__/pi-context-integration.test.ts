import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createAgentSession, DefaultResourceLoader, defineTool, estimateTokens,
  ModelRuntime, SessionManager, SettingsManager,
} from "@brainpilot/pi-sdk";
import { installContextCompactionGuard } from "../context-compaction.js";
import { resolveSessionModel } from "../pi-provider.js";
import { MasAgent } from "../mas-agent.js";
import { EventBus } from "../event-bus.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

type RecordedMessage = { role: string; content?: unknown; toolCallId?: string };
type RecordedContext = { systemPrompt: string; messages: RecordedMessage[] };

/**
 * Pi 1.7.0 builds summary requests through normalizeContext(), so the prompt is
 * not necessarily messages[0]: a leading system message is prepended and the
 * payload is the following user message. Two prompt shapes exist:
 *   - history summary: "<conversation>..." (compaction.js:529)
 *   - split-turn prefix summary: "# Conversation..." (compaction.js:735)
 * Match the payload wherever the user turn sits so a real summarization request
 * is never mistaken for a normal provider request.
 */
function isSummarizationRequest(context: RecordedContext): boolean {
  return context.messages.some((message) => {
    if (message.role !== "user") return false;
    const content = JSON.stringify(message.content);
    return content.includes("<conversation>") || content.includes("# Conversation");
  });
}

function reply(model: { api: string; provider: string; id: string }, content: unknown[], stopReason = "stop", totalTokens = 100, errorMessage?: string) {
  const message = {
    role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
    usage: { input: totalTokens - 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason, errorMessage, timestamp: Date.now(),
  };
  return {
    result: async () => message,
    async *[Symbol.asyncIterator]() { yield { type: "done", message }; },
  };
}

async function realPiHarness(beforeGuard?: (session: Awaited<ReturnType<typeof createAgentSession>>["session"]) => void) {
  const root = await mkdtemp(join(tmpdir(), "bp-pi-context-"));
  roots.push(root);
  const agentDir = join(root, "agent");
  const { model, modelRuntime } = await resolveSessionModel(
    { ModelRuntime }, agentDir,
    { providerId: "local-fixture", baseUrl: "https://unused.invalid", api: "anthropic-messages",
      apiKey: "test-only", modelId: "fixture", contextWindow: 1_000, maxTokens: 200 },
  );
  const settingsManager = SettingsManager.create(root, agentDir, { projectTrusted: true });
  // Pi 1.7.0 compacts before the next assistant response itself
  // (agent-session.js:482-490, 599). Keep the session reserve below the model's
  // output budget so Pi's own threshold (window - reserveTokens,
  // compaction.js:173-176) sits above this fixture's 900-token context, while
  // the product guard's stricter threshold (window - max(reserveTokens, maxTokens),
  // context-compaction.ts:104-109) still fires. That exercises the guard's
  // single-compaction contract instead of letting Pi pre-empt and then duplicate it.
  settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 50, keepRecentTokens: 310 },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: root, agentDir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true,
  });
  await resourceLoader.reload();
  const manager = SessionManager.inMemory(root);
  const tool = defineTool({
    name: "inflate", label: "Inflate", description: "Return a deterministic fixture",
    parameters: { type: "object", properties: { step: { type: "integer" } }, required: ["step"] },
    execute: async (_id, args) => ({
      content: [{ type: "text", text: args.step === 1 ? "A".repeat(1_200) : "B".repeat(80) }],
      details: {},
    }),
  });
  const { session } = await createAgentSession({
    cwd: root, tools: ["inflate"], customTools: [tool], model: model as never, modelRuntime: modelRuntime as never,
    resourceLoader, settingsManager, sessionManager: manager,
  });
  session.settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 50, keepRecentTokens: 310 },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  beforeGuard?.(session);
  installContextCompactionGuard(session, estimateTokens as never);
  return { session, manager, model: model as { api: string; provider: string; id: string } };
}

/** 2d failing fixture: reserveTokens 250 (above maxTokens 200) plus a 120-char
 * appended system prompt. Pi's threshold and the guard's are both 750 here, so
 * Pi compacts at the turn boundary and the rebuilt context (~774-794) still
 * exceeds the guard budget; this is the branch-end-compaction path. */
async function realPiBoundaryCompactionHarness() {
  const root = await mkdtemp(join(tmpdir(), "bp-pi-context-boundary-"));
  roots.push(root);
  const agentDir = join(root, "agent");
  const { model, modelRuntime } = await resolveSessionModel(
    { ModelRuntime }, agentDir,
    { providerId: "local-fixture", baseUrl: "https://unused.invalid", api: "anthropic-messages",
      apiKey: "test-only", modelId: "fixture", contextWindow: 1_000, maxTokens: 200 },
  );
  const settingsManager = SettingsManager.create(root, agentDir, { projectTrusted: true });
  settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 250, keepRecentTokens: 310 },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: root, agentDir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true,
    appendSystemPrompt: ["X".repeat(120)],
  });
  await resourceLoader.reload();
  const manager = SessionManager.inMemory(root);
  const tool = defineTool({
    name: "inflate", label: "Inflate", description: "Return a deterministic fixture",
    parameters: { type: "object", properties: { step: { type: "integer" } }, required: ["step"] },
    execute: async (_id, args) => ({
      content: [{ type: "text", text: args.step === 1 ? "A".repeat(1_200) : "B".repeat(80) }],
      details: {},
    }),
  });
  const { session } = await createAgentSession({
    cwd: root, tools: ["inflate"], customTools: [tool], model: model as never, modelRuntime: modelRuntime as never,
    resourceLoader, settingsManager, sessionManager: manager,
  });
  session.settingsManager.applyOverrides({
    compaction: { enabled: true, reserveTokens: 250, keepRecentTokens: 310 },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  installContextCompactionGuard(session, estimateTokens as never);
  return { session, model: model as { api: string; provider: string; id: string } };
}

async function primeHistory(
  session: Awaited<ReturnType<typeof realPiHarness>>["session"],
  model: Awaited<ReturnType<typeof realPiHarness>>["model"],
) {
  session.agent.streamFunction = (() => reply(model, [{ type: "text", text: "Prior completed work" }])) as never;
  await session.prompt("Earlier task with completed answer");
}

describe("isSummarizationRequest", () => {
  it("matches Pi 1.7.0 summary requests whose user payload is not messages[0]", () => {
    expect(isSummarizationRequest({
      systemPrompt: "summary-system",
      messages: [
        { role: "system", content: "summary-system" },
        { role: "user", content: [{ type: "text", text: "<conversation>\n[User]: hi" }] },
      ],
    })).toBe(true);
  });

  it("matches the split-turn prefix summary prompt", () => {
    expect(isSummarizationRequest({
      systemPrompt: "summary-system",
      messages: [
        { role: "system", content: "summary-system" },
        { role: "user", content: [{ type: "text", text: "# Conversation\n[User]: hi" }] },
      ],
    })).toBe(true);
  });

  it("does not match a normal provider request", () => {
    expect(isSummarizationRequest({
      systemPrompt: "You are a helpful research assistant.",
      messages: [
        { role: "system", content: "You are a helpful research assistant." },
        { role: "user", content: "Complete two tool steps" },
        { role: "assistant", content: [{ type: "text", text: "done" }] },
      ],
    })).toBe(false);
  });
});

describe("Pi 0.84.2 backport context recovery integration (no network)", () => {
  it("compacts before a second tool-loop request and retains the summary through later turns", async () => {
    const { session, manager, model } = await realPiHarness();
    await primeHistory(session, model);
    const contexts: RecordedContext[] = [];
    let summaries = 0;
    let requests = 0;
    const events: Array<{ type: string; reason?: string; errorMessage?: string }> = [];
    session.subscribe((event) => events.push(event));
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      if (isSummarizationRequest(context)) {
        summaries++;
        return reply(model, [{ type: "text", text: "SUMMARY: first tool completed" }]);
      }
      contexts.push({ systemPrompt: context.systemPrompt, messages: structuredClone(context.messages) });
      requests++;
      if (requests <= 2) {
        return reply(model, [{ type: "toolCall", id: `call-${requests}`, name: "inflate",
          arguments: { step: requests } }], "toolUse", requests === 1 ? 600 : 180);
      }
      return reply(model, [{ type: "text", text: "done" }]);
    }) as never;

    await session.prompt("Complete two tool steps");
    expect(requests).toBe(3);
    expect(summaries).toBeGreaterThan(0);
    expect(events.some((event) => event.type === "compaction_end" && event.reason === "threshold" && !event.errorMessage)).toBe(true);
    const raw = manager.getEntries();
    expect(raw.some((entry) => entry.type === "compaction")).toBe(true);
    // 1.7.0 persists the leading system message that normalizeContext creates
    // (transcript.js:8-28) through message_end (agent-session.js:825-830), so the
    // branch has one more message entry than 0.84.2: system, prior user,
    // prior assistant, current user, assistant tool call, tool result,
    // compaction, assistant tool call, tool result, final assistant.
    expect(raw.filter((entry) => entry.type === "message")).toHaveLength(9);
    // Pi keeps the active tool call/result pair. Earlier completed history is
    // summarized, and the next tool turn must keep using that rebuilt branch.
    for (const context of contexts.slice(1)) {
      const text = JSON.stringify(context.messages);
      expect(text).toContain("SUMMARY: first tool completed");
      expect(text).not.toContain("Earlier task with completed answer");
      expect(text).toContain("A".repeat(1_200));
    }
    const replay = manager.buildSessionContext().messages as RecordedMessage[];
    const callIds = new Set<string>();
    for (const message of replay) {
      if (message.role === "assistant") {
        for (const block of (message.content ?? []) as Array<{ type?: string; id?: string }>) {
          if (block.type === "toolCall" && block.id) callIds.add(block.id);
        }
      }
      if (message.role === "toolResult") expect(callIds.has(message.toolCallId ?? "")).toBe(true);
    }
    session.dispose();
  });

  it("survives Pi's boundary compaction when the guard estimate stays above its budget", async () => {
    // 2d failing fixture (reserveTokens 250 > maxTokens 200, large appended
    // system prompt): Pi compacts at the turn boundary, the rebuilt context is
    // still above window - max(reserveTokens, maxTokens), and the guard used to
    // call _runAutoCompaction on a branch that already ends in compaction.
    const { session, model } = await realPiBoundaryCompactionHarness();
    await primeHistory(session, model);
    const events: Array<{
      type: string;
      reason?: string;
      errorMessage?: string;
      result?: unknown;
      message?: { role?: string; stopReason?: string; errorMessage?: string };
    }> = [];
    session.subscribe((event) => events.push(event as never));
    let requests = 0;
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      if (isSummarizationRequest(context)) {
        return reply(model, [{ type: "text", text: "SUMMARY: first tool completed" }]);
      }
      requests++;
      if (requests === 1) {
        return reply(model, [{ type: "toolCall", id: "call-1", name: "inflate",
          arguments: { step: 1 } }], "toolUse", 600);
      }
      return reply(model, [{ type: "text", text: "done" }]);
    }) as never;

    await session.prompt("Complete one tool step");

    const failureMessages = events
      .flatMap((event) => [event.errorMessage, event.message?.errorMessage])
      .filter((message): message is string => message?.startsWith("Context compaction failed") ?? false);
    expect(failureMessages).toEqual([]);
    expect(events.some((event) => event.type === "message_end"
      && event.message?.role === "assistant"
      && event.message.stopReason === "error")).toBe(false);
    const compactions = events.filter((event) => event.type === "compaction_end" && event.reason === "threshold");
    expect(compactions).toHaveLength(1);
    expect(compactions[0].result).toBeTruthy();
    expect(requests).toBeGreaterThanOrEqual(2);
    const assistantEnds = events.filter((event) => event.type === "message_end" && event.message?.role === "assistant");
    expect(assistantEnds.at(-1)?.message?.stopReason).toBe("stop");
    session.dispose();
  });

  it("surfaces summary HTTP 400 once and does not issue an output-limit recovery prompt", async () => {
    const { session, model } = await realPiHarness();
    await primeHistory(session, model);
    const bus = new EventBus();
    const captured: Array<{ type: string; code?: string; message?: string }> = [];
    bus.subscribe((event) => captured.push(event));
    const agent = new MasAgent({ sessionId: "pi-rejected-summary", name: "Engineer", role: "expert",
      session: session as never, bus });
    let summaries = 0;
    let providerRequests = 0;
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      if (isSummarizationRequest(context)) {
        summaries++;
        return reply(model, [], "error", 0,
          '400 {"error":{"code":"data_inspection_failed"}}') as never;
      }
      providerRequests++;
      return reply(model, [{ type: "toolCall", id: "call-1", name: "inflate", arguments: { step: 1 } }],
        "toolUse", 600);
    }) as never;
    await agent.prompt("One tool step");
    expect(summaries).toBe(1);
    expect(providerRequests).toBe(1);
    expect(captured.find((event) => event.type === "RUN_ERROR"))
      .toMatchObject({ code: "CONTEXT_COMPACTION_SUMMARY_FAILED" });
    expect(agent.lastErrorKind).toBe("fatal");
    agent.stop();
  });

  it("cancels compaction during async auth before the summarizer can start", async () => {
    let enteredAuth!: () => void;
    let releaseAuth!: () => void;
    const authEntered = new Promise<void>((resolve) => { enteredAuth = resolve; });
    const authGate = new Promise<void>((resolve) => { releaseAuth = resolve; });
    const { session, model } = await realPiHarness((pi) => {
      const original = pi._getSummarizationRequestAuth.bind(pi);
      pi._getSummarizationRequestAuth = async (selectedModel) => {
        enteredAuth();
        await authGate;
        return original(selectedModel);
      };
    });
    await primeHistory(session, model);
    const bus = new EventBus();
    const captured: Array<{ type: string }> = [];
    bus.subscribe((event) => captured.push(event));
    const agent = new MasAgent({ sessionId: "pi-stop-summary", name: "Engineer", role: "expert",
      session: session as never, bus });
    let summaryCalls = 0;
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      if (isSummarizationRequest(context)) {
        summaryCalls++;
        return reply(model, [{ type: "text", text: "late summary" }]);
      }
      return reply(model, [{ type: "toolCall", id: "call-1", name: "inflate", arguments: { step: 1 } }],
        "toolUse", 600);
    }) as never;
    const running = agent.prompt("One tool step");
    await authEntered;
    const stopping = agent.abort();
    releaseAuth();
    await stopping;
    await running;
    expect(summaryCalls).toBe(0);
    expect(captured.some((event) => event.type === "RUN_ERROR")).toBe(false);
    expect(captured.some((event) => event.type === "RUN_FINISHED")).toBe(true);
    agent.stop();
  });

  it("does not compact again when a post-compaction usage is only timestamp-stale (799 vs 200)", async () => {
    const { session, manager, model } = await realPiHarness();
    await primeHistory(session, model);
    // reserve 250 makes the guard budget 1000 - max(250, 200) = 750.
    session.settingsManager.applyOverrides({
      compaction: { enabled: true, reserveTokens: 250, keepRecentTokens: 310 },
      retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
    });

    // Reproduce the r2d A4 shape: the guard's full sum is 799, while the last
    // post-compaction assistant reports usage.totalTokens = 200 and its own
    // timestamp is older than the compaction entry. Pi's entry-order rule trusts
    // that usage; the guard's old timestamp rule rejected it and compacted.
    const systemTokens = manager.buildSessionProjection().messages
      .filter((message) => message.role === "system")
      .reduce((sum, message) => sum + estimateTokens(message as never), 0);
    const summaryTokens = 799 - systemTokens;
    expect(summaryTokens).toBeGreaterThan(0);
    manager.appendCompaction("S".repeat(summaryTokens * 4), null, 799);
    const usageMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 190, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 200,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now() - 60_000,
    };
    manager.appendMessage(usageMessage as never);
    const projection = manager.buildSessionProjection();
    session.agent.state.messages = projection.messages as never;

    expect(projection.messages.at(-1)).toBe(usageMessage);
    expect(projection.messages.reduce((sum, message) => sum + estimateTokens(message as never), 0)).toBe(799);
    expect(estimateTokens(usageMessage as never)).toBe(0);

    // Replace Pi's compactor so an unnecessary guard call is observable without
    // running a real summary request.
    let autoCompactions = 0;
    const guarded = session as unknown as {
      _runAutoCompaction: (...args: unknown[]) => Promise<boolean>;
    };
    guarded._runAutoCompaction = async () => {
      autoCompactions++;
      return false;
    };

    const request = [{ role: "user", content: "Continue after the compaction" }];
    await expect(session.agent.transformContext(request as never)).resolves.toEqual(request);
    expect(autoCompactions).toBe(0);
    session.dispose();
  });
});
