import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { createServer } from "../server.js";
import { SessionManager } from "../session-manager.js";

let root: string;
let manager: SessionManager;
const seen: Array<[string, string | undefined, string | undefined]> = [];
const profile = (id: string, models: string[]) => ({
  id, models, apiKeyEnv: "BP_TEST_PROFILE_PLACEHOLDER", baseUrl: "https://fixture.invalid",
});
const a = profile("a", ["a1", "shared", "a2"]);
const b = profile("b", ["b1", "shared"]);
const binding = { providerId: "a", modelId: "a1" };
const refPath = (id: string) => join(root, ".bp", id, "provider.json");
const profilesPath = () => join(root, "bp_template", "providers.json");
async function configure(selectedProfileId: string, profiles = [a, b]) {
  await writeFile(profilesPath(), JSON.stringify({ profiles, selectedProfileId }));
}

function start(persist = true) {
  return new SessionManager({
    dataRoot: root, persist,
    agentFactory: async (args) => {
      seen.push([args.agentName, args.providerConfig?.providerId, args.providerConfig?.modelId]);
      return mockAgentFactory(args);
    },
  });
}
beforeEach(async () => {
  vi.stubEnv("BP_TEST_PROFILE_PLACEHOLDER", "synthetic");
  seen.length = 0;
  root = await mkdtemp(join(tmpdir(), "bp-provider-binding-"));
  await mkdir(join(root, "bp_template"));
  await configure("a");
  manager = start();
});
afterEach(async () => {
  manager.shutdown();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("Conversation provider selection", () => {
  it("keeps the creation default for later experts and restart, and reads the new default for new conversations", async () => {
    const api = createServer({ manager, dataRoot: root }).app;
    const res = await api.request("/sessions", { method: "POST", body: '{"domainResources":"base"}' });
    expect(res.status).toBe(201);
    const { session } = await res.json();
    expect(session).toMatchObject(binding);
    expect(JSON.parse(await readFile(refPath(session.id), "utf8"))).toEqual(binding);
    await manager.ensureAgent(session.id, "principal");
    await configure("b", [profile("a", ["a2", "shared"]), b]);
    const preferences = await readFile(profilesPath(), "utf8");
    await manager.ensureAgent(session.id, "librarian");
    const next = await manager.createSession({ domainResources: "base" });
    expect(next).toMatchObject({ providerId: "b", modelId: "b1" });
    manager.shutdown();
    manager = start();
    await manager.restoreFromDisk();
    await manager.ensureAgent(session.id, "writer");
    expect(seen).toEqual([["principal", "a", "a1"], ["librarian", "a", "a1"], ["writer", "a", "a1"]]);
    expect(await readFile(profilesPath(), "utf8")).toBe(preferences);
  });

  it.each([
    [{ providerId: "", modelId: "" }, binding],
    [{ providerId: "b" }, { providerId: "b", modelId: "b1" }],
    [{ modelId: "shared" }, { providerId: "a", modelId: "shared" }],
    [{ providerId: "b", modelId: "shared" }, { providerId: "b", modelId: "shared" }],
  ] as const)("binds only the resolved pair for %j", async (input, expected) => {
    const s = await manager.createSession({ ...input, domainResources: "base" });
    expect(s).toMatchObject(expected);
    await configure("b", [a, profile("b", ["shared", "b1"])]);
    await manager.ensureAgent(s.id, "principal");
    expect(seen[0]).toEqual(["principal", expected.providerId, expected.modelId]);
    expect(JSON.parse(await readFile(refPath(s.id), "utf8"))).toEqual(expected);
  });

  it("respects an explicit child model within the original provider", async () => {
    const s = await manager.createSession({ domainResources: "base" });
    await configure("b");
    const child = (modelId?: string) => manager["createSubagentSession"](manager["sessions"].get(s.id)!, {
      childId: "leaf", parentAgent: "librarian", cwd: root, historyPath: join(root, "child.jsonl"),
      profile: { name: "fixture", description: "", allowedParents: ["librarian"], builtinTools: [],
        systemTools: [], mcp: false, prompt: "", modelId },
      submitTool: { name: "submit_result", description: "", parameters: { type: "object" },
        execute: async () => ({ content: [] }) },
    });
    await child();
    await child("a2");
    await expect(child("b1")).rejects.toThrow(/not configured/);
    expect(seen).toEqual([["leaf", "a", "a1"], ["leaf", "a", "a2"]]);
    expect(manager.getSession(s.id)).toMatchObject(binding);
  });

  it("leaves the environment fallback unbound when there is no usable provider", async () => {
    await configure("none", []);
    const s = await manager.createSession({ domainResources: "base" });
    expect(s.providerId).toBeUndefined();
    expect(s.modelId).toBeUndefined();
    await manager.ensureAgent(s.id, "principal");
    expect(seen[0]).toEqual(["principal", undefined, undefined]);
    await expect(stat(refPath(s.id))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not invent a binding for a legacy session or change its metadata on reopen", async () => {
    const id = "legacy";
    const folder = join(root, ".bp", id);
    await mkdir(folder, { recursive: true });
    const meta = join(folder, "meta.json");
    await writeFile(meta, JSON.stringify({ id, title: "original", domainResources: "base" }));
    const before = (await stat(meta)).mtimeMs;
    await manager.restoreFromDisk();
    await manager.evictSession(id);
    const reopened = await manager.createSession({ id, ...binding });
    expect(reopened.providerId).toBeUndefined();
    expect(reopened.title).toBe("original");
    expect((await stat(meta)).mtimeMs).toBe(before);
    await expect(stat(refPath(id))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each([{ providerId: "a" }, { modelId: "shared" }])(
    "does not backfill legacy partial references: %j", async (legacy) => {
      const id = "legacy-partial";
      const folder = join(root, ".bp", id);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "meta.json"), JSON.stringify({ id, domainResources: "base" }));
      const raw = JSON.stringify(legacy);
      await writeFile(refPath(id), raw);
      await manager.restoreFromDisk();
      const s = manager.getSession(id);
      expect(s?.providerId).toBe(legacy.providerId);
      expect(s?.modelId).toBe(legacy.modelId);
      expect(await readFile(refPath(id), "utf8")).toBe(raw);
    },
  );

  it("leaves an unusable default unbound and still rejects an invalid explicit model", async () => {
    vi.stubEnv("BP_TEST_PROFILE_PLACEHOLDER", "");
    const empty = await manager.createSession({ domainResources: "base" });
    await expect(stat(refPath(empty.id))).rejects.toMatchObject({ code: "ENOENT" });
    expect(empty.providerId).toBeUndefined();
    vi.stubEnv("BP_TEST_PROFILE_PLACEHOLDER", "synthetic");
    await expect(manager.createSession({ providerId: "a", modelId: "missing" })).rejects.toThrow(/not configured/);
  });

  it("keeps a bound session visible after profile deletion and refuses silent fallback", async () => {
    const s = await manager.createSession({ domainResources: "base" });
    const before = (await stat(refPath(s.id))).mtimeMs;
    await configure("b", [b]);
    await manager.evictSession(s.id);
    expect(await manager.listSessions()).toEqual([expect.objectContaining(binding)]);
    expect(manager.getSession(s.id)).toBeUndefined();
    const same = await manager.createSession({ id: s.id, providerId: "b", modelId: "b1" });
    expect(same).toMatchObject(binding);
    await expect(manager.ensureAgent(s.id, "writer")).rejects.toThrow(/no longer configured/);
    expect((await stat(refPath(s.id))).mtimeMs).toBe(before);
  });

  it("makes concurrent same-ID creation reuse the first choice without bypassing resource checks", async () => {
    const id = "same";
    const first = manager.createSession({ id, ...binding, domainResources: "base" });
    const repeat = manager.createSession({ id, providerId: "b", domainResources: "base" });
    const conflict = manager.createSession({ id, domainResources: "full" });
    await expect(conflict).rejects.toThrow(/domainResources/);
    for (const s of await Promise.all([first, repeat])) expect(s).toMatchObject(binding);
    expect(JSON.parse(await readFile(refPath(id), "utf8"))).toEqual(binding);
  });

  it("does not claim success after a failed reference write and allows retry", async () => {
    const id = "failed-ref";
    vi.spyOn(manager as unknown as { writeProviderRef(): Promise<void> }, "writeProviderRef")
      .mockRejectedValueOnce(new Error("synthetic write failure"));
    await expect(manager.createSession({ id })).rejects.toThrow(/synthetic write failure/);
    expect(manager.getSession(id)).toBeUndefined();
    await expect(manager.createSession({ id })).resolves.toMatchObject(binding);
  });

  it("keeps the effective selection in memory even when persistence is disabled", async () => {
    manager.shutdown();
    manager = start(false);
    const s = await manager.createSession({ domainResources: "base" });
    await configure("b");
    await manager.ensureAgent(s.id, "principal");
    expect(seen[0]).toEqual(["principal", "a", "a1"]);
    await expect(stat(refPath(s.id))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
