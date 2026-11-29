/**
 * Real Pi 1.7.0 rollback proof (no network).
 *
 * The test drives a real AgentSession + SessionManager with a fake streaming
 * model. It aborts the second turn after the user message, assistant tool call
 * and (partially) the tool result have been persisted, rolls the branch back to
 * the last completed turn, and asserts on the messages the model actually
 * receives for the third turn.
 *
 * Why this test exists: event-mapping.test.ts uses a hand-written stub, so it
 * never exercises AgentSession.prepareRequest(), which in Pi 1.7.0 replaces the
 * request messages with SessionManager.buildSessionProjection().messages.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createAgentSession, DefaultResourceLoader, defineTool,
  ModelRuntime, SessionManager, SettingsManager,
} from "@brainpilot/pi-sdk";
import { resolveSessionModel } from "../pi-provider.js";
import { RealAgentSession } from "../agent-factory.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

type RecordedMessage = { role: string; content?: unknown; toolCallId?: string };
type RecordedContext = { messages: RecordedMessage[] };
type ModelId = { api: string; provider: string; id: string };

function reply(
  model: ModelId,
  content: unknown[],
  stopReason = "stop",
  totalTokens = 100,
) {
  const message = {
    role: "assistant", content, api: model.api, provider: model.provider, model: model.id,
    usage: { input: totalTokens - 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason, timestamp: Date.now(),
  };
  return {
    result: async () => message,
    async *[Symbol.asyncIterator]() { yield { type: "done", message }; },
  };
}

async function realPiHarness() {
  const root = await mkdtemp(join(tmpdir(), "bp-pi-rollback-"));
  roots.push(root);
  const agentDir = join(root, "agent");
  const { model, modelRuntime } = await resolveSessionModel(
    { ModelRuntime }, agentDir,
    { providerId: "local-fixture", baseUrl: "https://unused.invalid", api: "anthropic-messages",
      apiKey: "test-only", modelId: "fixture", contextWindow: 200_000, maxTokens: 4_096 },
  );
  const settingsManager = SettingsManager.create(root, agentDir, { projectTrusted: true });
  const settingsOverrides = {
    retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
  };
  settingsManager.applyOverrides(settingsOverrides);
  const resourceLoader = new DefaultResourceLoader({
    cwd: root, agentDir, settingsManager, noExtensions: true, noSkills: true, noContextFiles: true,
  });
  await resourceLoader.reload();
  const manager = SessionManager.inMemory(root);

  // The tool never completes on its own; the test aborts the turn while it is
  // running, so the persisted branch contains a cancelled tool call.
  let signalToolStarted!: () => void;
  const toolStarted = new Promise<void>((resolve) => { signalToolStarted = resolve; });
  const hold = defineTool({
    name: "hold", label: "Hold", description: "Block until the turn is aborted",
    parameters: { type: "object", properties: {}, required: [] },
    execute: async (_toolCallId: string, _args: Record<string, unknown>, signal?: AbortSignal) => {
      signalToolStarted();
      await new Promise<void>((_resolve, reject) => {
        const onAbort = () => reject(new Error("tool interrupted by abort"));
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      return { content: [{ type: "text", text: "unreachable" }], details: {} };
    },
  });

  const { session } = await createAgentSession({
    cwd: root, tools: ["hold"], customTools: [hold],
    model: model as never, modelRuntime: modelRuntime as never,
    resourceLoader, settingsManager, sessionManager: manager,
  });
  // createAgentSession reloads SettingsManager, discarding pre-creation overrides.
  settingsManager.applyOverrides(settingsOverrides);
  return { session, manager, model: model as ModelId, toolStarted };
}

describe("Pi 1.7.0 interrupted-turn rollback (real AgentSession, no network)", () => {
  it("keeps the aborted user text and tool call out of the next provider request", async () => {
    const { session, manager, model, toolStarted } = await realPiHarness();
    const wrapped = new RealAgentSession(session as never, new Map());

    // Turn 1: complete normally. Its content must survive the rollback.
    session.agent.streamFunction = (() =>
      reply(model, [{ type: "text", text: "FIRST_TURN_ANSWER" }])) as never;
    await wrapped.prompt("FIRST_TURN_USER");

    // Turn 2: emit a tool call, then abort while the tool is running so the
    // user message + assistant tool call + tool result are partially persisted.
    let secondRequests = 0;
    session.agent.streamFunction = (() => {
      secondRequests++;
      if (secondRequests === 1) {
        return reply(model, [{ type: "toolCall", id: "aborted-call-1", name: "hold", arguments: {} }], "toolUse");
      }
      // Defensive: if Pi loops after the tool result, do not start another
      // never-ending tool call while abort() is waiting for idle.
      return reply(model, [{ type: "text", text: "SHOULD_NOT_CONTINUE" }]);
    }) as never;
    const secondTurn = wrapped.prompt("SECOND_TURN_USER");
    await toolStarted;
    await wrapped.abort();
    await secondTurn.catch(() => { /* abort rejects or resolves the prompt */ });

    // Precondition: the aborted turn really did write partial entries.
    const afterAbort = JSON.stringify(manager.buildSessionContext().messages);
    expect(afterAbort).toContain("SECOND_TURN_USER");
    expect(afterAbort).toContain("aborted-call-1");

    wrapped.rollbackInterruptedTurn();

    // Turn 3: capture exactly what prepareRequest hands to the provider. This
    // is the primary assertion: Pi 1.7.0 builds the request from the projection,
    // not from the wrapper's cached state.

    const contexts: RecordedContext[] = [];
    session.agent.streamFunction = ((_: unknown, context: RecordedContext) => {
      contexts.push({ messages: structuredClone(context.messages) });
      return reply(model, [{ type: "text", text: "THIRD_TURN_ANSWER" }]);
    }) as never;
    await wrapped.prompt("THIRD_TURN_USER");

    expect(contexts).toHaveLength(1);
    const thirdRequest = JSON.stringify(contexts[0].messages);
    expect(thirdRequest).toContain("FIRST_TURN_USER");
    expect(thirdRequest).toContain("FIRST_TURN_ANSWER");
    expect(thirdRequest).toContain("THIRD_TURN_USER");
    expect(thirdRequest).not.toContain("SECOND_TURN_USER");
    expect(thirdRequest).not.toContain("aborted-call-1");

    // Secondary: the canonical SessionManager context is clean as well.
    const afterRollback = JSON.stringify(manager.buildSessionContext().messages);
    expect(afterRollback).toContain("FIRST_TURN_USER");
    expect(afterRollback).toContain("FIRST_TURN_ANSWER");
    expect(afterRollback).not.toContain("SECOND_TURN_USER");
    expect(afterRollback).not.toContain("aborted-call-1");

    session.dispose();
  }, 20_000);
});
