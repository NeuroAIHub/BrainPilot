/**
 * 32K regression: the diagnostic shape (≈10.9K system prompt + two long
 * exchanges) must compact and keep answering instead of dying with
 * CONTEXT_COMPACTION_FAILED. Uses the real Pi 1.7.0 session with a fake stream
 * function, so no network or credentials are involved.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createAgentSession, DefaultResourceLoader, estimateTokens,
  ModelRuntime, SessionManager, SettingsManager,
} from "@brainpilot/pi-sdk";
import { installContextCompactionGuard } from "../context-compaction.js";
import { resolveCompactionSettings, resolveSessionModel } from "../pi-provider.js";
import { MasAgent } from "../mas-agent.js";
import { EventBus } from "../event-bus.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

type RecordedMessage = { role: string; content?: unknown };
type RecordedContext = { systemPrompt: string; messages: RecordedMessage[] };

/** Pi 1.7.0 wraps summary payloads in a user turn after a system message. */
function isSummarizationRequest(context: RecordedContext): boolean {
  return context.messages.some((message) => {
    if (message.role !== "user") return false;
    const content = JSON.stringify(message.content);
    return content.includes("<conversation>") || content.includes("# Conversation");
  });
}

function reply(
  model: { api: string; provider: string; id: string },
  text: string,
  stopReason = "stop",
  totalTokens = 100,
) {
  const message = {
    role: "assistant", content: [{ type: "text", text }], api: model.api,
    provider: model.provider, model: model.id,
    usage: {
      input: Math.max(0, totalTokens - 10), output: 10, cacheRead: 0, cacheWrite: 0,
      totalTokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason, timestamp: Date.now(),
  };
  return {
    result: async () => message,
    async *[Symbol.asyncIterator]() { yield { type: "done", message }; },
  };
}

async function smallWindowHarness() {
  const root = await mkdtemp(join(tmpdir(), "bp-pi-32k-"));
  roots.push(root);
  const agentDir = join(root, "agent");
  const window = 32_768;
  const settings = resolveCompactionSettings(window)!;
  const { model, modelRuntime } = await resolveSessionModel(
    { ModelRuntime }, agentDir,
    {
      providerId: "local-fixture", baseUrl: "https://unused.invalid",
      api: "anthropic-messages", apiKey: "test-only", modelId: "fixture",
      contextWindow: window, maxTokens: 8_192,
    },
  );
  const settingsManager = SettingsManager.create(root, agentDir, { projectTrusted: true });
  settingsManager.applyOverrides({
    compaction: { enabled: true, ...settings },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: root, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noContextFiles: true,
    // ≈10.9K tokens, matching the diagnostic's large product system prompt.
    appendSystemPrompt: ["S".repeat(43_600)],
  });
  await resourceLoader.reload();
  const manager = SessionManager.inMemory(root);
  const { session } = await createAgentSession({
    cwd: root, tools: [], customTools: [], model: model as never,
    modelRuntime: modelRuntime as never, resourceLoader, settingsManager,
    sessionManager: manager,
  });
  session.settingsManager.applyOverrides({
    compaction: { enabled: true, ...settings },
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  });
  installContextCompactionGuard(session, estimateTokens as never);
  return {
    session, manager, settings,
    model: model as { api: string; provider: string; id: string },
  };
}

describe("32K compaction regression (real Pi 1.7.0, fake stream)", () => {
  it("compacts a realistic 10.9K-system-prompt conversation and keeps answering", async () => {
    const { session, manager, model } = await smallWindowHarness();
    const events: Array<{ type: string; reason?: string; errorMessage?: string; result?: unknown }> = [];
    session.subscribe((event) => events.push(event as never));

    let replies = 0;
    let summaries = 0;
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      if (isSummarizationRequest(context)) {
        summaries += 1;
        return reply(model, "SUMMARY: first long exchange");
      }
      replies += 1;
      if (replies === 1) return reply(model, "A".repeat(48_000), "stop", 25_000);
      if (replies === 2) return reply(model, "B".repeat(120), "stop", 12_500);
      return reply(model, "continued answer", "stop", 12_000);
    }) as never;

    await session.prompt("first long task ".repeat(500));
    const systemTokens = manager.buildSessionProjection().messages
      .filter((message) => message.role === "system")
      .reduce((sum, message) => sum + estimateTokens(message as never), 0);
    expect(systemTokens).toBeGreaterThan(10_000);
    expect(systemTokens).toBeLessThan(11_500);

    const bus = new EventBus();
    const captured: Array<{ type: string; code?: string; message?: string }> = [];
    bus.subscribe((event) => captured.push(event));
    const agent = new MasAgent({
      sessionId: "pi-32k-regression", name: "Engineer", role: "expert",
      session: session as never, bus,
    });

    await agent.prompt("second long task ".repeat(200));
    // The pre-compaction usage (25,000) crossed the 24,576 trigger, so Pi
    // compaction ran before the second reply. The reply's own usage reflects
    // the rebuilt 32K context, as a real provider would.
    expect(summaries).toBe(1);
    expect(events.some((event) => event.type === "compaction_end"
      && Boolean(event.result) && !event.errorMessage)).toBe(true);

    await agent.prompt("continue after the long task");

    expect(summaries).toBeGreaterThanOrEqual(1);
    expect(replies).toBe(3);
    const successfulCompactions = events.filter(
      (event) => event.type === "compaction_end" && event.reason === "threshold"
        && Boolean(event.result) && !event.errorMessage,
    );
    expect(successfulCompactions.length).toBeGreaterThanOrEqual(1);
    expect(events.some((event) => event.type === "compaction_end"
      && (event.errorMessage ?? "").startsWith("Context compaction failed"))).toBe(false);
    expect(captured.filter((event) => event.type === "RUN_ERROR"
      && (event.code === "CONTEXT_COMPACTION_FAILED"
        || event.code === "CONTEXT_COMPACTION_NO_CUT_POINT"
        || event.code === "CONTEXT_COMPACTION_SUMMARY_FAILED"))).toEqual([]);
    const assistantEnds = events.filter((event) => event.type === "message_end");
    expect(assistantEnds.length).toBeGreaterThan(0);
    expect(manager.getEntries().some((entry) => entry.type === "compaction")).toBe(true);
    agent.stop();
    session.dispose();
  });
});
