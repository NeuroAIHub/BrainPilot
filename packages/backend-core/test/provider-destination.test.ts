import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  createProfile, ProviderBindingError, readProviders, resolveProfileApiKey,
  updateProfile, writeLocalSettings,
} from "../src/config.js";
import { probeProvider } from "../src/provider-probe.js";

const net = vi.hoisted(() => ({
  request: vi.fn(),
  lookup: vi.fn(),
}));

// No socket or resolver access, including on an unexpected code path.
vi.mock("node:https", async (load) => ({ ...await load<typeof import("node:https")>(), request: net.request }));
vi.mock("node:http", async (load) => ({ ...await load<typeof import("node:http")>(), request: net.request }));
vi.mock("node:dns/promises", () => ({ lookup: net.lookup }));

const input = { baseUrl: "https://model.example:8443/team/v1", apiKey: "synthetic-key", model: "demo" };
const publicAnswer = { address: "93.184.216.34", family: 4 };
const privateAnswer = { address: "10.20.30.40", family: 4 };
const fakeFetch = () => vi.fn(async (_url: string, _opts: RequestInit) => new Response(null, { status: 204 }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("saved provider credential binding", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "provider-binding-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it.each([false, true])("requires explicit replacement across both update paths (env=%s)", async (env) => {
    const p = await createProfile(dir, {
      ...input, models: ["demo"], apiKey: env ? "" : input.apiKey, apiKeyEnv: env ? "QA_KEY" : undefined,
    });
    const before = await readProviders(dir);
    for (const baseUrl of ["https://other.example/team/v1", "https://model.example/team/v1",
      input.baseUrl + "/other", input.baseUrl + "?v=2", input.baseUrl.replace("https:", "http:")]) {
      await expect(updateProfile(dir, p.id, { baseUrl })).rejects.toBeInstanceOf(ProviderBindingError);
      for (const apiKey of ["", "  ", "****", "synt…-key", "env:$QA_KEY"]) {
        await expect(writeLocalSettings(dir, { baseUrl, apiKey })).rejects.toBeInstanceOf(ProviderBindingError);
      }
    }
    await expect(updateProfile(dir, p.id, { adapter: "openai" })).rejects.toBeInstanceOf(ProviderBindingError);
    await expect(updateProfile(dir, p.id, { api: "openai-responses" })).rejects.toBeInstanceOf(ProviderBindingError);
    expect(await readProviders(dir)).toEqual(before);

    const renamed = await updateProfile(dir, p.id, { name: "new", baseUrl: input.baseUrl + "/", apiKey: "****" });
    expect(renamed?.apiKeyEnv).toBe(p.apiKeyEnv);
    expect(renamed?.apiKey).toBe(p.apiKey);
    await writeLocalSettings(dir, { baseUrl: "https://next.example/api", apiKey: "replacement" });
    const [next] = (await readProviders(dir)).profiles;
    expect(next!.apiKeyEnv).toBeUndefined();
    expect(await resolveProfileApiKey(next!, { dataDir: dir, env: { QA_KEY: "synthetic-env" } })).toBe("replacement");
  });

  it("takes local destination trust only from server configuration", async () => {
    const baseUrl = "http://127.0.0.1:11434/v1";
    const p = await createProfile(dir, { baseUrl, models: ["saved"] });
    const fetchFn = fakeFetch();
    const check = async (allowed: string) => {
      const app = createApp({
        orchestrator: { ensureRuntime: vi.fn(), stopRuntime: vi.fn(), health: vi.fn() },
        dataDir: dir, serveWeb: false, fetchFn: fetchFn as never,
        env: { BP_TRUSTED_PROVIDER_BASE_URLS: allowed },
      });
      const response = await app.request("/api/provider/profiles/" + p.id + "/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trustedBaseUrls: [baseUrl] }),
      });
      return (await response.json() as { health_status: string }).health_status;
    };
    expect(await check("")).toBe("unavailable");
    expect(await check(baseUrl + "/other")).toBe("unavailable");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await check(baseUrl)).toBe("healthy");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("tests only persisted fields and refuses unbound edits via both HTTP routes", async () => {
    const p = await createProfile(dir, { baseUrl: input.baseUrl, apiKeyEnv: "QA_KEY", models: ["saved"] });
    const fetchFn = fakeFetch();
    const app = createApp({
      orchestrator: { ensureRuntime: vi.fn(), stopRuntime: vi.fn(), health: vi.fn() },
      dataDir: dir, serveWeb: false, fetchFn: fetchFn as never, env: { QA_KEY: "synthetic-env" },
    });
    const patch = { base_url: "https://other.example", api_key: "env:$QA_KEY", models: ["other"] };
    const profile = "/api/provider/profiles/" + p.id;
    const payload = { headers: { "content-type": "application/json" }, body: JSON.stringify(patch) };
    for (const route of ["/api/settings", profile]) {
      const r = await app.request(route, { method: "PUT", ...payload });
      expect(r.status).toBe(400);
      expect(await r.text()).not.toMatch(/example|synthetic-env|QA_KEY/);
    }
    const test = await app.request(profile + "/test", { method: "POST", ...payload });
    expect(test.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchFn.mock.calls[0]!;
    expect(url).toBe(input.baseUrl + "/messages");
    expect(JSON.parse(String(opts.body)).model).toBe("saved");
    expect(new Headers(opts.headers).get("x-api-key")).toBe("synthetic-env");
    expect(opts.redirect).toBe("error");
    expect(await test.text()).not.toContain("synthetic-env");
  });
});

describe("model probe destination policy", () => {
  it("uses the resolved address once and retains the exact TLS name, port and path", async () => {
    vi.stubEnv("NODE_ENV", "production");
    net.lookup.mockResolvedValueOnce([publicAnswer]).mockResolvedValue([privateAnswer]);
    const fetchFn = fakeFetch();
    const destroy = vi.fn();
    net.request.mockImplementation((_opts, callback) => ({
      once: vi.fn(),
      end: () => callback({ statusCode: 200, destroy }),
    }));
    const result = await probeProvider(input, { fetchFn: fetchFn as never });
    expect(result.status).toBe("healthy");
    expect(net.lookup).toHaveBeenCalledTimes(1);
    expect(net.request).toHaveBeenCalledTimes(1);
    expect(net.request.mock.calls[0]![0]).toMatchObject({
      hostname: publicAnswer.address, family: 4, port: "8443", agent: false,
      servername: "model.example", rejectUnauthorized: true, path: "/team/v1/messages",
      headers: { host: "model.example:8443" },
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalled();
    expect((await probeProvider(input, { fetchFn: fetchFn as never })).status).toBe("error");
    expect(net.request).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicit Azure version and refuses redirects without reading the body", async () => {
    const destroy = vi.fn();
    net.request.mockImplementation((_opts, callback) => ({
      once: vi.fn(), end: () => callback({ statusCode: 307, destroy }),
    }));
    net.lookup.mockResolvedValue([publicAnswer]);
    const result = await probeProvider({
      ...input, api: "azure-openai-responses",
      baseUrl: "https://service.openai.azure.com:8443/openai?api-version=2025-01-01",
    });
    expect(net.request).toHaveBeenCalledTimes(1);
    expect(net.request.mock.calls[0]![0]).toMatchObject({
      hostname: publicAnswer.address, port: "8443", servername: "service.openai.azure.com",
      path: "/openai/v1/responses?api-version=2025-01-01",
    });
    expect(destroy).toHaveBeenCalled();
    expect(result.status).toBe("error");
    expect(result.message).toContain("307");
  });

  it("rejects disallowed protocol, address classes and mixed results before connecting", async () => {
    const fetchFn = fakeFetch();
    const opts = { fetchFn: fetchFn as never, resolve: async () => [publicAnswer, privateAnswer] };
    for (const baseUrl of [input.baseUrl, "http://model.example", "https://localhost",
      "https://[::1]", "https://[::ffff:127.0.0.1]", "https://127.0.0.1", "https://10.0.0.2",
      "https://[fc00::4]", "https://[fe80::1]", "https://0.0.0.0", "file:///demo", "https://user@model.example",
      "https://model.example#fragment", "https://model.example?tenant=other", "https://model.example?"]) {
      expect((await probeProvider({ ...input, baseUrl }, opts)).status).toBe("error");
    }
    for (const baseUrl of ["http://169.254.0.1", "https://[fd00:ec2::254]", "https://100.64.0.1"]) {
      expect((await probeProvider({ ...input, baseUrl }, { ...opts, trustedBaseUrls: [baseUrl] })).status).toBe("error");
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(net.request).not.toHaveBeenCalled();
  });

  it("authorizes exact configured private models while keeping public HTTP disabled", async () => {
    const fetchFn = fakeFetch();
    const baseUrl = "http://local-model.example:8100/team";
    const opts = { fetchFn: fetchFn as never, trustedBaseUrls: [baseUrl], resolve: async () => [privateAnswer] };
    expect((await probeProvider({ ...input, baseUrl }, opts)).status).toBe("healthy");
    for (const other of [baseUrl + "/else", baseUrl.replace("8100", "8101")]) {
      expect((await probeProvider({ ...input, baseUrl: other }, opts)).status).toBe("error");
    }
    expect((await probeProvider({ ...input, baseUrl }, { ...opts, resolve: async () => [publicAnswer] })).status).toBe("error");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not follow redirects, return provider content, or reflect errors", async () => {
    for (const status of [302, 403]) {
      const fetchFn = vi.fn(async () => new Response(input.apiKey, { status }));
      const result = await probeProvider(input, { fetchFn: fetchFn as never });
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(result.message).toContain(String(status));
      expect(result.message).not.toContain(input.apiKey);
    }
    const fetchFn = vi.fn(async () => { throw new Error(input.baseUrl + input.apiKey); });
    expect((await probeProvider(input, { fetchFn: fetchFn as never })).message).not.toMatch(/example|synthetic-key/);
  });

  it("ignores a late resolver after the probe budget expires", async () => {
    const fetchFn = fakeFetch();
    let finish!: () => void;
    const delayed = new Promise<typeof publicAnswer[]>((done) => { finish = () => done([publicAnswer]); });
    const result = await probeProvider(input, { fetchFn: fetchFn as never, resolve: () => delayed, timeoutMs: 5 });
    expect(result.message).toMatch(/timed out/i);
    finish();
    await delayed;
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
