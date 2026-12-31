import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { startKbBuild } from "../src/kb-builder.js";

vi.mock("../src/kb-builder.js", async original => ({
  ...await original<typeof import("../src/kb-builder.js")>(),
  startKbBuild: vi.fn(() => ({ ok: true, startedAt: 1 })),
}));

let root: string;
let config: string;
const saved = JSON.stringify({
  ocr: { PRESET: "openai", API_KEY: "original-fixture", BASE_URL: "https://old.invalid", MODEL: "old", PROMPT: "old" },
  keep: true,
});

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), "bp-ocr-"));
  config = join(root, "source", "API_config.json");
  await mkdir(join(root, "source"));
  await mkdir(join(root, "scripts"));
  await writeFile(join(root, "scripts", "build_kb.py"), "");
  await writeFile(config, saved);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function request(path: "build" | "api-config", body?: object) {
  const app = createApp({
    kbRoot: root, dataDir: root, serveWeb: false, env: {},
    orchestrator: { ensureRuntime: vi.fn(), stopRuntime: vi.fn(), health: async () => true },
  });
  const origin = "http://localhost:9001";
  return app.request(origin + "/api/kb/" + path, {
    method: !body ? "GET" : path === "build" ? "POST" : "PUT",
    headers: { host: "localhost:9001", origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  }, { incoming: { socket: { remoteAddress: "127.0.0.1" } } });
}

it("keeps the retired selection readable, blocks its use and never silently migrates it", async () => {
  expect(await (await request("api-config")).json()).toMatchObject({ ocrPreset: "openai" });
  for (const path of ["build", "api-config"] as const) {
    for (const data of [{}, { ocrPreset: "openai", ocrApiKey: "fixture" }, { ocrPreset: "siliconflow" },
      { ocrPreset: "custom", ocrApiKey: "new" }, { ocrApiKey: "new" }]) {
      const response = await request(path, data);
      expect(response.status).toBe(400);
      expect(await response.text()).toMatch(/select an OCR service/i);
    }
  }
  expect((await request("build", { skip: ["ocr"], only: ["ocr"] })).status).toBe(400);
  expect(startKbBuild).not.toHaveBeenCalled();
  expect(await readFile(config, "utf8")).toBe(saved);
});

it("allows non-OCR work and deliberate key deletion without forwarding retired fields", async () => {
  for (const data of [{ skip: ["ocr"] }, { only: ["chunk"] }]) {
    expect((await request("build", data)).status).toBe(200);
    expect(startKbBuild).toHaveBeenLastCalledWith(expect.objectContaining({
      ocrPreset: undefined, ocrApiKey: undefined, ocrBaseUrl: undefined, ocrModel: undefined, ocrPrompt: undefined,
    }));
  }
  expect((await request("api-config", { ocrApiKey: "" })).status).toBe(200);
  const { ocr } = JSON.parse(await readFile(config, "utf8"));
  expect(ocr.PRESET).toBe("openai");
  expect(ocr.API_KEY).toBeUndefined();
});

it("requires an explicit destination for one-off use and resets overrides only on save", async () => {
  const selection = { ocrPreset: "siliconflow", ocrApiKey: "new-fixture" };
  expect((await request("build", selection)).status).toBe(400);
  const custom = { ...selection, ocrPreset: "custom", ocrBaseUrl: "https://new.invalid/v1", ocrModel: "vision" };
  expect((await request("build", custom)).status).toBe(200);
  expect(startKbBuild).toHaveBeenCalledWith(expect.objectContaining({ ...custom, ocrPrompt: undefined }));
  expect(await readFile(config, "utf8")).toBe(saved);
  expect((await request("api-config", selection)).status).toBe(200);
  const file = JSON.parse(await readFile(config, "utf8"));
  expect(file.ocr).toEqual({ PRESET: selection.ocrPreset, API_KEY: selection.ocrApiKey });
  expect(file.keep).toBe(true);
  expect((await request("build", {})).status).toBe(200);
  expect(startKbBuild).toHaveBeenLastCalledWith(expect.objectContaining({ ...selection, ocrBaseUrl: undefined }));
});

it("blocks an inherited retired preset only when no active saved preset takes precedence", async () => {
  vi.stubEnv("OCR_PRESET", "openai");
  try {
    await writeFile(config, "{}");
    expect((await request("build", {})).status).toBe(400);
    expect(startKbBuild).not.toHaveBeenCalled();
    const custom = { ocrPreset: "custom", ocrBaseUrl: "https://custom.invalid/v1", ocrModel: "vision", ocrApiKey: "fixture" };
    expect((await request("api-config", custom)).status).toBe(200);
    expect((await request("build", {})).status).toBe(200);
    expect(startKbBuild).toHaveBeenCalledWith(expect.objectContaining(custom));
  } finally {
    vi.unstubAllEnvs();
  }
});
