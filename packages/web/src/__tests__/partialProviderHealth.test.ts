import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../utils/api";
import { normalizeProviderProfile } from "../contracts/backend";
import { selectedModelStatus } from "../components/chat/ProviderModelControl";
import { resolveComposerSelection } from "../components/chat/useComposerProviders";

const pro = "deepseek-v4-pro";
const flash = "deepseek-v4-flash";
const short = "deepseek-flash";
const shared = {
  id: "deep", name: "DeepSeek", models: [pro, flash, short], isShared: true, isActive: true,
  healthStatus: "unavailable", modelHealth: [{ model: pro, status: "unavailable" }],
};
const draft = { activeProvider: null, selectedModel: "", source: "none" as const };
const provider = normalizeProviderProfile(shared);

describe("shared provider with sampled health", () => {
  it("distinguishes an explicit failed check from untested models in the same service", () => {
    expect(selectedModelStatus(provider, pro)).toBe("unavailable");
    expect(selectedModelStatus(provider, flash)).toBe("unknown");
    expect(selectedModelStatus(provider, short)).toBe("unknown");
  });

  it("uses the model's own availability, without promoting unknown to healthy", () => {
    const modelHealth = [
      ...shared.modelHealth,
      { model: flash, status: "healthy" },
      { model: short, status: "degraded" },
    ];
    const full = normalizeProviderProfile({ ...shared, modelHealth });
    expect(selectedModelStatus(full, pro)).toBe("unavailable");
    expect(selectedModelStatus(full, flash)).toBe("healthy");
    expect(selectedModelStatus(full, short)).toBe("degraded");
  });

  it("permits the exact untested preference and keeps the model order unchanged", () => {
    const selection = resolveComposerSelection({
      profiles: [provider], current: draft, preferredModel: flash, isDraft: true,
    });
    expect(selection.selectedModel).toBe(flash);
    expect(selection.source).toBe("preference");
    expect(provider.models).toEqual([pro, flash, short]);
  });

  it("does not reassign a previous session when its model failed", () => {
    const selection = resolveComposerSelection({
      profiles: [provider], current: draft, isDraft: false,
      sessionProviderId: shared.id, sessionModelId: pro, preferredModel: flash,
    });
    expect(selection.selectedModel).toBe(pro);
    expect(selection.source).toBe("session");
  });

  it("keeps model-specific failures even when the overall service is healthy", () => {
    expect(selectedModelStatus(normalizeProviderProfile({ ...shared, healthStatus: "healthy" }), pro))
      .toBe("unavailable");
  });

  it("keeps existing non-shared fallback semantics", () => {
    const personal = normalizeProviderProfile({ ...shared, isShared: false, name: "Personal" });
    expect(selectedModelStatus(personal, flash)).toBe("unavailable");
  });

  it("uses a shared provider failure if the provider has no per-model observations", () => {
    const down = normalizeProviderProfile({ ...shared, modelHealth: [] });
    expect(selectedModelStatus(down, flash)).toBe("unavailable");
  });

  it("does not change an explicitly healthy Kimi, or disable an unknown private model", () => {
    const kimi = normalizeProviderProfile({
      id: "kimi", isShared: true, models: ["kimi-k3"], healthStatus: "healthy",
      modelHealth: [{ model: "kimi-k3", status: "healthy" }],
    });
    const personal = normalizeProviderProfile({ id: "private", isShared: false, models: ["custom-model"] });
    expect(selectedModelStatus(kimi, "kimi-k3")).toBe("healthy");
    expect(selectedModelStatus(personal, "custom-model")).toBe("unknown");
  });
});

describe("manual provider check responses", () => {
  afterEach(() => vi.unstubAllGlobals());

  const statuses = [
    { model: pro, status: "unavailable" },
    { model: flash, status: "healthy", latencyMs: 210 },
    { model: short, status: "degraded", latencyMs: 7200 },
  ];
  const legacy = { overallStatus: "unavailable", checkedAt: 120, models: statuses };
  const response = (body: unknown) => {
    const fetch = vi.fn(async () => Response.json(body));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  for (const [kind, body, expectedStatus] of [
    ["original snapshot", legacy, "degraded"],
    ["extended snapshot", { ...legacy, id: "deep", name: "DeepSeek", healthStatus: "unavailable", healthCheckedAt: 120, modelHealth: statuses }, "unavailable"],
    ["full model service", { ...shared, healthStatus: "unavailable", healthCheckedAt: 120, modelHealth: statuses }, "unavailable"],
  ] as const) {
    it(`normalizes the ${kind} while preserving the picker model IDs`, async () => {
      const fetch = response(body);
      const tested = await api.providers.test("deep", provider);
      expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/provider/profiles/deep/test", expect.objectContaining({ method: "POST" }));
      expect(tested).toMatchObject({
        id: "deep", name: "DeepSeek", models: [pro, flash, short],
        healthStatus: expectedStatus, healthCheckedAt: 120, modelHealth: statuses,
      });
      expect(selectedModelStatus(tested, flash)).toBe("healthy");
      expect(selectedModelStatus(tested, pro)).toBe("unavailable");
      expect(provider.modelHealth).toHaveLength(1);
    });
  }

  it("rejects an empty legacy snapshot without clearing the prior observations", async () => {
    response({ overallStatus: "unknown", checkedAt: 100, models: [] });
    await expect(api.providers.test("deep", provider)).rejects.toThrow();
    expect(provider.modelHealth).toMatchObject([{ model: pro, status: "unavailable" }]);
    expect(provider.models).toEqual([pro, flash, short]);
  });

  it("rejects observations returned for a different service", async () => {
    response({ ...legacy, id: "other" });
    await expect(api.providers.test("deep", provider)).rejects.toThrow();
  });

  it("rejects a response containing only unlisted models", async () => {
    response({ ...legacy, models: [{ model: "absent", status: "healthy" }] });
    await expect(api.providers.test("deep", provider)).rejects.toThrow();
  });

  it.each([undefined, null, 0, -10, "not-a-time"])("rejects an invalid check time %s", async (checkedAt) => {
    response({ ...legacy, checkedAt });
    await expect(api.providers.test("deep", provider)).rejects.toThrow();
  });

  it.each([
    [["degraded"], "degraded"],
    [["healthy", "unknown"], "healthy"],
    [["unknown"], "unknown"],
    [["unavailable"], "degraded"],
    [["unavailable", "unavailable", "unavailable"], "unavailable"],
  ] as const)("summarizes a legacy sample %j as %s", async (states, expected) => {
    const models = states.map((status, index) => ({ model: shared.models[index], status }));
    response({ ...legacy, models });
    const result = await api.providers.test("deep", provider);
    expect(result.healthStatus).toBe(expected);
    expect(result.modelHealth).toMatchObject(models);
  });

  it("prefers a newer service summary over the legacy worst status", async () => {
    response({ ...legacy, healthStatus: "degraded", modelHealth: statuses });
    const result = await api.providers.test("deep", provider);
    expect(result.healthStatus).toBe("degraded");
    expect(result.models).toEqual([pro, flash, short]);
  });

  it("normalizes the private custom model shape without changing its status or model name", () => {
    const current = normalizeProviderProfile({
      id: "personal", name: "Personal", models: ["custom-model"], isShared: false,
      healthStatus: "healthy", modelHealth: [{ model: "custom-model", status: "healthy" }],
    });
    expect(current).toMatchObject({
      id: "personal", models: ["custom-model"], isShared: false, healthStatus: "healthy",
    });
    expect(selectedModelStatus(current, "custom-model")).toBe("healthy");
  });
});
