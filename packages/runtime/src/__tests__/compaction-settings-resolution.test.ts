/**
 * A3: the 1M compaction override must follow the model the request actually
 * uses, not only the raw providerConfig. When ANTHROPIC_CONTEXT_WINDOW=1000000
 * is the only window source, the resolved gateway model carries 1M but
 * resolveCompactionSettings(providerConfig?.contextWindow) saw undefined and
 * left Pi on its 16K default.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  resolveCompactionSettings,
  resolveGatewayModel,
  resolveSessionModel,
  type PiProviderSdk,
} from "../pi-provider.js";
import { realAgentFactory } from "../agent-factory.js";

const ENV_KEYS = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_CONTEXT_WINDOW",
  "ANTHROPIC_MAX_TOKENS",
  "ANTHROPIC_API_KEY",
  "BP_MODELS_JSON",
  "BP_MODEL_PROVIDER",
  "PI_CODING_AGENT_DIR",
] as const;

/** Fake SDK that returns the model descriptor exactly as Pi would load it. */
function sdkReadingModelsJson(): PiProviderSdk {
  return {
    ModelRuntime: {
      create: async ({ modelsPath }) => ({
        getError: () => undefined,
        getModel: (provider, modelId) => {
          if (!modelsPath) return undefined;
          const cfg = JSON.parse(readFileSync(modelsPath, "utf8")) as {
            providers?: Record<string, { models?: Array<{ id: string; contextWindow?: number; maxTokens?: number }> }>;
          };
          const spec = cfg.providers?.[provider]?.models?.find((model) => model.id === modelId);
          return spec
            ? { provider, id: modelId, contextWindow: spec.contextWindow, maxTokens: spec.maxTokens }
            : undefined;
        },
        setRuntimeApiKey: async () => {},
      }),
    },
  };
}

describe("compaction settings follow the resolved model window (A3)", () => {
  let root: string;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bp-compaction-resolution-"));
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("takes the 1M reserve from the env-only path, matching the providerConfig path", async () => {
    process.env.ANTHROPIC_BASE_URL = "https://unused.invalid";
    process.env.ANTHROPIC_MODEL = "fixture";
    process.env.ANTHROPIC_CONTEXT_WINDOW = "1000000";
    const sdk = sdkReadingModelsJson();

    const envResolved = await resolveGatewayModel(sdk, join(root, "agent-env"));
    expect(envResolved.model).toMatchObject({ contextWindow: 1_000_000, maxTokens: 32_768 });

    const providerResolved = await resolveSessionModel(sdk, join(root, "agent-provider"), {
      providerId: "provider-fixture",
      baseUrl: "https://unused.invalid",
      api: "anthropic-messages",
      apiKey: "test-only",
      modelId: "fixture",
      contextWindow: 1_000_000,
    });
    expect(providerResolved.model).toMatchObject({ contextWindow: 1_000_000 });

    const envSettings = resolveCompactionSettings(envResolved.model as { contextWindow?: number });
    const providerSettings = resolveCompactionSettings(
      providerResolved.model as { contextWindow?: number },
    );
    expect(envSettings).toEqual({
      enabled: true,
      reserveTokens: 100_000,
      keepRecentTokens: 64_000,
    });
    expect(envSettings).toEqual(providerSettings);
  });

  it("still supports an explicit window when the model descriptor omits it", () => {
    expect(resolveCompactionSettings(undefined, 1_000_000)).toEqual({
      enabled: true,
      reserveTokens: 100_000,
      keepRecentTokens: 64_000,
    });
    expect(resolveCompactionSettings({}, 1_000_000)).toEqual({
      enabled: true,
      reserveTokens: 100_000,
      keepRecentTokens: 64_000,
    });
  });

  it("realAgentFactory applies the 1M reserve on the env-only path", async () => {
    process.env.PI_CODING_AGENT_DIR = join(root, "agent-dir");
    process.env.ANTHROPIC_BASE_URL = "https://unused.invalid";
    process.env.ANTHROPIC_MODEL = "fixture";
    process.env.ANTHROPIC_CONTEXT_WINDOW = "1000000";
    process.env.ANTHROPIC_API_KEY = "test-only";

    const session = await realAgentFactory({
      sessionId: "a3-env-only",
      agentName: "Engineer",
      role: "expert",
      historyPath: join(root, "history.jsonl"),
      cwd: root,
      systemTools: [],
      allowedToolNames: [],
      systemPrompt: "",
      thinkingLevel: "off",
    });
    try {
      // RealAgentSession keeps the Pi AgentSession private; read the settings Pi
      // will actually use for this session (no network request is made here).
      const pi = (session as unknown as {
        s: { settingsManager: { getCompactionSettings(): { reserveTokens: number; keepRecentTokens: number } } };
      }).s;
      expect(pi.settingsManager.getCompactionSettings()).toMatchObject({
        reserveTokens: 100_000,
        keepRecentTokens: 64_000,
      });
    } finally {
      session.dispose();
    }
  });
});
