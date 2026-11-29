import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@brainpilot/pi-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSessionModel } from "../pi-provider.js";

// Route requests through the product ModelRuntime, which normalizes
// { systemPrompt, messages } into the provider transcript before delegating to
// the Chat Completions transport (model-runtime.js:497-503).
type RuntimeStream = {
  stream(model: unknown, context: unknown, options: Record<string, unknown>): {
    result(): Promise<unknown>;
  };
};

describe("custom provider system role (#549)", () => {
  let agentDir: string;
  beforeEach(() => {
    agentDir = mkdtempSync(join(tmpdir(), "bp-system-role-"));
    // Request inspection must never contact a real provider.
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(agentDir, { recursive: true, force: true });
  });

  it.each([
    ["https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", "openai-completions", "system"],
    ["https://unknown-gateway.example/v1", "openai-completions", "system"],
    ["https://unknown-gateway.example/v1", undefined, "system"],
    ["https://api.openai.com/v1", "openai-completions", "developer"],
    ["https://api.openai.com.proxy.example/v1", "openai-completions", "system"],
  ])("sends the correct role for %s (api=%s), retaining reasoning", async (baseUrl, api, role) => {
    const { model, modelRuntime } = await resolveSessionModel({ ModelRuntime }, agentDir, {
      providerId: "custom",
      modelId: "deepseek-v4-flash-0731",
      baseUrl,
      api,
      adapter: "openai",
      apiKey: "fake-test-key",
      reasoningEnabled: true,
    });
    expect(model).toMatchObject({ reasoning: true });
    const onPayload = vi.fn((_payload: unknown) => { throw new Error("STOP_BEFORE_NETWORK"); });
    await (modelRuntime as RuntimeStream).stream(model, {
      systemPrompt: "You are a helpful research assistant.",
      messages: [{ role: "user", content: "Hello", timestamp: 0 }],
    }, { apiKey: "fake-test-key", reasoningEffort: "medium", onPayload }).result();
    expect(onPayload).toHaveBeenCalledOnce();
    expect(onPayload.mock.calls[0]?.[0]).toMatchObject({
      messages: [
        { role, content: "You are a helpful research assistant." },
        { role: "user", content: "Hello" },
      ],
      reasoning_effort: "medium",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["anthropic-messages", "openai-responses", "azure-openai-responses"])(
    "does not add Chat Completions compatibility overrides to %s", async (api) => {
      await resolveSessionModel({ ModelRuntime }, agentDir, {
        providerId: "custom", modelId: "test-model", api,
        baseUrl: "https://gateway.example/v1", apiKey: "fake-test-key",
      });
      const cfg = JSON.parse(readFileSync(join(agentDir, "bp-session-custom-models.json"), "utf8"));
      expect(cfg.providers.custom.models[0].compat).toBeUndefined();
    },
  );
});
