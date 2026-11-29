import { describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { Orchestrator, RuntimeHandle } from "../src/orchestrator.js";

function fakeOrchestrator(baseUrl = "http://runtime.test"): Orchestrator {
  return {
    async ensureRuntime(): Promise<RuntimeHandle> {
      return { baseUrl };
    },
    async health() {
      return true;
    },
    async stopRuntime() {},
  };
}

/**
 * 32K / 128K must survive the create → read → update → clear path. The route
 * schemas are the only value gate, so widening the protocol preset set is what
 * lets these bodies through; the stored config type mirrors it.
 */
describe("provider profile context-window round-trip", () => {
  it("persists 32768 on create, returns it on read, and clears it with null", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "bp-provider-preset-"));
    const app = createApp({
      orchestrator: fakeOrchestrator(),
      fetchFn: vi.fn() as never,
      serveWeb: false,
      dataDir: dir,
      env: {},
    });

    const created = await app.request("/api/provider/profiles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Small window",
        base_url: "https://gw.example",
        api_key: "sk-secret",
        models: ["model-32k"],
        context_window: 32_768,
        max_tokens: 4_096,
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { id: string; context_window?: number; max_tokens?: number };
    expect(createdBody.context_window).toBe(32_768);
    expect(createdBody.max_tokens).toBe(4_096);

    const listed = (await (await app.request("/api/provider/profiles")).json()) as Array<{
      context_window?: number;
    }>;
    expect(listed[0]?.context_window).toBe(32_768);

    const stored = JSON.parse(
      await readFile(path.join(dir, "bp_template", "providers.json"), "utf8"),
    ) as { profiles: Array<{ contextWindow?: number }> };
    expect(stored.profiles[0]?.contextWindow).toBe(32_768);

    const updated = await app.request(`/api/provider/profiles/${createdBody.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ context_window: 131_072 }),
    });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as { context_window?: number }).context_window).toBe(131_072);
    const updatedStore = JSON.parse(
      await readFile(path.join(dir, "bp_template", "providers.json"), "utf8"),
    ) as { profiles: Array<{ contextWindow?: number }> };
    expect(updatedStore.profiles[0]?.contextWindow).toBe(131_072);

    const cleared = await app.request(`/api/provider/profiles/${createdBody.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ context_window: null }),
    });
    expect(cleared.status).toBe(200);
    expect((await cleared.json()) as Record<string, unknown>).not.toHaveProperty("context_window");
    const clearedStore = JSON.parse(
      await readFile(path.join(dir, "bp_template", "providers.json"), "utf8"),
    ) as { profiles: Array<{ contextWindow?: number }> };
    expect(clearedStore.profiles[0]).not.toHaveProperty("contextWindow");
  });
});
