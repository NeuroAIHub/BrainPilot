import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, type CreateAppOptions } from "../src/app.js";
import { MODEL_MIRROR, PYPI_MIRROR } from "../src/kb-request.js";

const fake = vi.hoisted(() => ({
  materialize: vi.fn(async () => "/fixture/knowledge"),
  start: vi.fn(() => ({ ok: true, startedAt: 1 })),
  cancel: vi.fn(() => ({ ok: true })),
  probe: vi.fn(() => ({})),
  status: vi.fn(() => ({})),
  readSaved: vi.fn(async () => ({})),
  writeSaved: vi.fn(async () => {}),
  readProfiles: vi.fn(async () => ({ profiles: [] })),
  upload: vi.fn(async () => ({})),
}));
vi.mock("../src/kb-builder.js", () => ({
  findKbRoot: () => "/fixture/knowledge", startKbBuild: fake.start,
  startKbFullSetup: fake.start, startKbEnvSetup: fake.start, startKbModelSetup: fake.start,
  cancelKbBuild: fake.cancel, probeKbEnvironment: fake.probe, getKbBuildStatus: fake.status,
}));
vi.mock("../src/kb-pdf-upload.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/kb-pdf-upload.js")>(),
  ensureKbRoot: fake.materialize, saveKbPdfStream: fake.upload,
}));
vi.mock("../src/config.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/config.js")>(),
  readKbApiConfig: fake.readSaved, writeKbApiConfig: fake.writeSaved, readProviders: fake.readProfiles,
}));

const loopback = "http://localhost:9001";
const origin = "https://demo.invalid";
const local = "127.0.0.1";
const front = "192.0.2.5";
const bridge = "192.0.2.6";
const json = { "content-type": "application/json" };
const trusted = { trustedGatewayIps: [front], localForwarderIps: [bridge], publicOrigins: [origin] };
const orchestrator = {
  ensureRuntime: vi.fn(async () => ({ baseUrl: "http://fixture.invalid" })),
  stopRuntime: vi.fn(async () => {}), health: async () => true,
};
function app(opts: Partial<CreateAppOptions> = {}) {
  return createApp({
    orchestrator, env: {}, serveWeb: false,
    fetchFn: vi.fn(async () => new Response("{}", { headers: json })),
    ...opts,
  });
}
function bindings(peer: string) {
  return { incoming: { socket: { remoteAddress: peer } } };
}
function write(path: string, body: unknown, headers: Record<string,string> = {}) {
  return app().request(loopback + "/api/" + path, {
    method: path === "kb/api-config" ? "PUT" : "POST",
    headers: { host: "localhost:9001", origin: loopback, ...json, ...headers },
    body: JSON.stringify(body),
  }, bindings(local));
}

beforeEach(() => vi.clearAllMocks());

describe("KB management policy", () => {
  it.each(["build", "setup-env", "setup-models", "setup-full", "probe", "api-config", "cancel"])(
    "rejects client-owned setup options before %s side effects", async action => {
      for (const input of [{ python: "fixture" }, { kbRoot: "fixture" }, { pipIndexUrl: "https://example.invalid/simple" }, { hfMirror: "https://example.invalid" }]) {
        expect((await write("kb/" + action, input)).status).toBe(400);
      }
      for (const work of Object.values(fake)) expect(work).not.toHaveBeenCalled();
    },
  );
  it("prevents setup fields from being supplied through query parameters", async () => {
    for (const name of ["status", "inventory", "events", "api-config"]) {
      expect((await app().request("/api/kb/" + name + "?kbRoot=fixture")).status).toBe(400);
    }
    expect((await write("kb/setup-env?python=fixture", {})).status).toBe(400);
    expect((await write("kb/pdfs?filename=a.pdf&kbRoot=fixture", {}, { "content-type": "application/pdf" })).status).toBe(400);
    for (const work of Object.values(fake)) expect(work).not.toHaveBeenCalled();
  });
  it("uses the server root and a boolean to select the built-in package mirror", async () => {
    expect((await write("kb/setup-full", { pipIndexUrl: PYPI_MIRROR, hfMirror: MODEL_MIRROR, reinstall: false })).status).toBe(200);
    expect(fake.start).toHaveBeenCalledExactlyOnceWith({
      usePipMirror: true, kbRoot: "/fixture/knowledge", hfMirror: MODEL_MIRROR,
      hfToken: undefined, reinstall: false,
    });
    expect((await write("kb/setup-env", { pipIndexUrl: PYPI_MIRROR + "/" })).status).toBe(400);
    expect(fake.start).toHaveBeenCalledTimes(1);
  });
  it("retains ordinary setup, build, probe, cancellation and streaming PDF requests", async () => {
    expect((await write("kb/setup-env", {})).status).toBe(200);
    expect((await write("kb/setup-models", {})).status).toBe(200);
    expect((await write("kb/build", { skip: ["ocr"], ocrLimit: 10 })).status).toBe(200);
    expect((await write("kb/probe", {})).status).toBe(200);
    expect((await app().request("/api/kb/cancel", { method: "POST" })).status).toBe(200);
    const body = new Uint8Array([1, 2, 3]);
    const result = await app().request("/api/kb/pdfs?filename=paper.pdf", {
      method: "POST", body, headers: { "content-type": "application/pdf" },
    });
    expect(result.status).toBe(201);
    expect(fake.upload).toHaveBeenCalledWith("/fixture/knowledge", "paper.pdf", expect.any(ReadableStream));
    expect(fake.start).toHaveBeenCalledTimes(3);
  });
  it("does not move already bound OCR or metadata credentials to a different destination", async () => {
    fake.readSaved.mockResolvedValue({ ocrApiKey: "fixture", ocrPreset: "custom", ocrBaseUrl: "https://old.invalid" });
    expect((await write("kb/build", { ocrBaseUrl: "https://new.invalid" })).status).toBe(400);
    expect((await write("kb/api-config", { ocrPreset: "openai" })).status).toBe(400);
    expect((await write("kb/build", { metaBaseUrl: "https://new.invalid" })).status).toBe(400);
    expect(fake.materialize).not.toHaveBeenCalled();
    expect(fake.writeSaved).not.toHaveBeenCalled();
    expect(fake.start).not.toHaveBeenCalled();
    expect((await write("kb/build", { ocrBaseUrl: "https://old.invalid" })).status).toBe(200);
  });
});

describe("management access", () => {
  it("checks direct hosts, origins, metadata and content types before mutation", async () => {
    for (const header of [{ origin: "null" }, { origin: "http://localhost:3000" }, { host: "other.invalid" }, { "sec-fetch-site": "cross-site" }]) {
      expect((await write("kb/setup-env", {}, header)).status).toBe(403);
    }
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      expect((await write("kb/setup-env", {}, { "content-type": type })).status).toBe(415);
    }
    for (const input of [null, true, [], "malformed"]) expect((await write("kb/build", input)).status).toBe(400);
    expect(fake.start).not.toHaveBeenCalled();
    expect(fake.materialize).not.toHaveBeenCalled();
  });
  it("does not grant management via a matching Host or forwarded address alone", async () => {
    const main = app(trusted);
    for (const path of ["settings", "provider/profiles", "kb/status", "mcp-servers", "plugins/installed", "tool-toggles"]) {
      const res = await main.request(loopback + "/api/" + path, {
        headers: { host: "localhost:9001", "x-forwarded-for": local },
      }, bindings("192.0.2.44"));
      expect(res.status).toBe(403);
    }
  });
  it("accepts a local CLI and a published local port without treating Docker as a gateway", async () => {
    const main = app(trusted);
    for (const peer of [local, "::1", "::ffff:127.0.0.1", bridge]) {
      const res = await main.request(loopback + "/api/kb/cancel", { method: "POST", headers: { host: "localhost:9001" } }, bindings(peer));
      expect(res.status).toBe(200);
    }
    expect((await main.request(loopback + "/api/kb/cancel", {
      method: "POST", headers: { host: "localhost:9001", "x-bp-user": "researcher" },
    }, bindings(bridge))).status).toBe(403);
  });
  it("supports a trusted TLS-terminating front with a preserved host and exact external origin", async () => {
    const main = app(trusted);
    const writeAt = (site: string) => main.request("http://demo.invalid/api/kb/setup-env", {
      method: "POST", headers: { ...json, host: "demo.invalid", origin: site, "x-bp-user": "researcher" }, body: "{}",
    }, bindings(front));
    expect((await writeAt(origin)).status).toBe(200);
    expect((await writeAt("http://demo.invalid")).status).toBe(403);
    expect(fake.start).toHaveBeenCalledTimes(1);
  });
});

describe("dynamic gateway identity", () => {
  it("does not start an anonymous runtime and rejects invalid identities without rewriting them", async () => {
    const main = app({ ...trusted, env: { BP_DYNAMIC: "1" } });
    const sessions = (id?: string, ip = front) => main.request(origin + "/api/sessions", {
      headers: { host: "demo.invalid", ...(id === undefined ? {} : { "x-bp-user": id }) },
    }, bindings(ip));
    expect((await sessions()).status).toBe(401);
    expect((await sessions("valid", bridge)).status).toBe(403);
    expect((await sessions("valid", local)).status).toBe(403);
    for (const value of ["", ".", "..", "local", "__default__", "a b", "a,b", "a".repeat(129)]) {
      expect((await sessions(value)).status).toBe(400);
    }
    expect(orchestrator.ensureRuntime).not.toHaveBeenCalled();
    expect((await sessions("research_01-a")).status).toBe(200);
    expect(orchestrator.ensureRuntime).toHaveBeenCalledExactlyOnceWith({ userId: "research_01-a" });
  });
  it("does not expose a shared write surface to a tenant", async () => {
    const main = app({ ...trusted, env: { BP_DYNAMIC: "true" }, kbManagementEnabled: true });
    const post = (path: string) => main.request(origin + "/api/" + path, {
      method: "POST", headers: { ...json, host: "demo.invalid", origin, "x-bp-user": "alice" }, body: "{}",
    }, bindings(front));
    expect((await post("kb/build")).status).toBe(404);
    expect((await post("provider/profiles")).status).toBe(403);
    expect((await post("settings")).status).toBe(403);
    expect(orchestrator.ensureRuntime).not.toHaveBeenCalled();
    expect(fake.start).not.toHaveBeenCalled();
  });
});
