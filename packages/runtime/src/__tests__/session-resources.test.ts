import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { McpBridge } from "../mcp-bridge.js";
import type { AgentSessionFactory } from "../types.js";
import {
  filterMcpToolsForSession,
  resolveSessionResources,
  toolTogglesForSession,
} from "../session-resources.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bp-session-resources-"));
  roots.push(dir);
  return dir;
}

async function writeSkill(base: string, category: string, name: string, description: string) {
  const dir = join(base, category, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`, "utf8");
}

function captureFactory(seen: Parameters<typeof mockAgentFactory>[0][]) {
  const factory: AgentSessionFactory = async (params) => {
    seen.push(params);
    return mockAgentFactory(params);
  };
  return factory;
}

describe("session resource scoping", () => {
  it("mounts only the selected always-on skill and hides the router", async () => {
    const dataRoot = await root();
    const skills = join(dataRoot, "bp_template", "skills");
    const router = join(dataRoot, "bp_template", "skills-router");
    await writeSkill(skills, "cat", "a", "alpha skill");
    await writeSkill(skills, "cat", "b", "beta skill");
    await writeSkill(router, "cat", "r", "router skill");

    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({ dataRoot, persist: false, agentFactory: captureFactory(seen) });
    const session = await manager.createSession({ resources: { skillIds: ["cat/a"] } });
    await manager.ensureAgent(session.id, "principal");

    const params = seen.find((entry) => entry.agentName === "principal")!;
    expect(params.skillPaths).toContain(join(skills, "cat", "a"));
    expect(params.skillPaths).not.toContain(join(skills, "cat", "b"));
    // No router skill was selected, so the router tool is not exposed at all.
    expect(params.systemTools.map((tool) => tool.name)).not.toContain("skill_search");
  });

  it("filters skill_search results to the selected router entries", async () => {
    const dataRoot = await root();
    const router = join(dataRoot, "bp_template", "skills-router");
    await writeSkill(router, "cat", "r", "router skill for eeg");
    await writeSkill(router, "cat", "s", "another skill for fmri");

    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({ dataRoot, persist: false, agentFactory: captureFactory(seen) });
    const session = await manager.createSession({ resources: { skillIds: ["cat/r"] } });
    await manager.ensureAgent(session.id, "principal");
    const params = seen.find((entry) => entry.agentName === "principal")!;
    expect(params.skillPaths ?? []).not.toContain(join(router, "cat", "r"));
    const tool = params.systemTools.find((entry) => entry.name === "skill_search");
    expect(tool).toBeDefined();
    const result = await tool!.execute({ mode: "query", keywords: "eeg" });
    const text = (result.content[0] as { text: string }).text;
    const parsed = JSON.parse(text) as { results: Array<{ name: string }> };
    expect(parsed.results.map((entry) => entry.name)).toEqual(["r"]);
  });


  it("keeps domainResources=base stronger than a resource selection", async () => {
    const dataRoot = await root();
    const skills = join(dataRoot, "bp_template", "skills");
    await writeSkill(skills, "cat", "a", "alpha skill");
    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({ dataRoot, persist: false, agentFactory: captureFactory(seen) });
    const session = await manager.createSession({
      domainResources: "base",
      resources: { skillIds: ["cat/a"], knowledgeBaseIds: ["local"] },
    });
    await manager.ensureAgent(session.id, "principal");
    const params = seen.find((entry) => entry.agentName === "principal")!;
    expect(params.skillPaths).toBeUndefined();
    expect(params.systemTools.map((tool) => tool.name)).not.toContain("skill_search");
    expect(params.systemTools.map((tool) => tool.name)).not.toContain("get_domain_knowledge_local");
  });

  it("keeps local knowledge tools for an empty list and drops them for a non-local selection", async () => {
    const dataRoot = await root();
    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({ dataRoot, persist: false, agentFactory: captureFactory(seen) });
    const inherited = await manager.createSession({});
    await manager.ensureAgent(inherited.id, "principal");
    const withoutScope = seen.find((entry) => entry.sessionId === inherited.id && entry.agentName === "principal")!;
    expect(withoutScope.systemTools.map((tool) => tool.name)).toContain("get_domain_knowledge_local");
    expect(withoutScope.systemTools.map((tool) => tool.name)).toContain("search_papers_local");

    // An empty list is the same as omitting the field: everything stays available.
    const empty = await manager.createSession({ resources: { knowledgeBaseIds: [] } });
    await manager.ensureAgent(empty.id, "principal");
    const withEmpty = seen.find((entry) => entry.sessionId === empty.id && entry.agentName === "principal")!;
    expect(withEmpty.systemTools.map((tool) => tool.name)).toContain("get_domain_knowledge_local");
    expect(withEmpty.systemTools.map((tool) => tool.name)).toContain("search_papers_local");

    const narrowed = await manager.createSession({ resources: { knowledgeBaseIds: ["not-local"] } });
    await manager.ensureAgent(narrowed.id, "principal");
    const withoutKb = seen.find((entry) => entry.sessionId === narrowed.id && entry.agentName === "principal")!;
    expect(withoutKb.systemTools.map((tool) => tool.name)).not.toContain("get_domain_knowledge_local");
    expect(withoutKb.systemTools.map((tool) => tool.name)).not.toContain("search_papers_local");

    const local = await manager.createSession({ resources: { knowledgeBaseIds: ["local"] } });
    await manager.ensureAgent(local.id, "principal");
    const withKb = seen.find((entry) => entry.sessionId === local.id && entry.agentName === "principal")!;
    expect(withKb.systemTools.map((tool) => tool.name)).toContain("get_domain_knowledge_local");
    expect(withKb.systemTools.map((tool) => tool.name)).toContain("search_papers_local");
  });

  it("keeps only MCP servers named by the conversation", async () => {
    const dataRoot = await root();
    await mkdir(join(dataRoot, "bp_template"), { recursive: true });
    await writeFile(join(dataRoot, "bp_template", "mcp_servers.json"), JSON.stringify({
      mcpServers: { alpha: { command: "alpha" }, beta: { command: "beta" } },
    }));
    const bridge = {
      connectAllWithStatus: async () => ({
        tools: [
          { name: "mcp__alpha__one", description: "", parameters: { type: "object" }, execute: async () => ({ content: [] }) },
          { name: "mcp__beta__two", description: "", parameters: { type: "object" }, execute: async () => ({ content: [] }) },
        ],
        connectedServers: ["alpha", "beta"],
        skippedServers: [],
        failures: [],
      }),
      close: async () => {},
    } as unknown as McpBridge;
    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({
      dataRoot,
      persist: false,
      agentFactory: captureFactory(seen),
      mcpBridge: bridge,
    });
    const session = await manager.createSession({ resources: { toolIds: ["alpha"] } });
    await manager.ensureAgent(session.id, "principal");
    const names = seen.find((entry) => entry.agentName === "principal")!.systemTools.map((tool) => tool.name);
    expect(names).toContain("mcp__alpha__one");
    expect(names).not.toContain("mcp__beta__two");
  });

  it("treats omitted and empty kinds as inherit after normalization", async () => {
    // Omitted toolIds: every MCP server is inherited.
    expect(filterMcpToolsForSession([
      { name: "mcp__a__x" },
      { name: "mcp__b__y" },
    ], resolveSessionResources({ skillIds: ["cat/a"] }))).toEqual([{ name: "mcp__a__x" }, { name: "mcp__b__y" }]);
    // Present but empty normalizes away, so it inherits the whole kind too.
    expect(resolveSessionResources({ toolIds: [] })).toBeUndefined();
    expect(filterMcpToolsForSession([
      { name: "mcp__a__x" },
      { name: "mcp__b__y" },
    ], resolveSessionResources({ toolIds: [] }))).toEqual([{ name: "mcp__a__x" }, { name: "mcp__b__y" }]);
    // Knowledge: omitted and empty both inherit the local KB.
    expect(toolTogglesForSession({ get_domain_knowledge_local: true }, resolveSessionResources({})))
      .toMatchObject({ get_domain_knowledge_local: true });
    expect(toolTogglesForSession(
      { get_domain_knowledge_local: true },
      resolveSessionResources({ knowledgeBaseIds: [] }),
    )).toMatchObject({ get_domain_knowledge_local: true });
  });

  it("clears one stored kind and returns a cleared scope to omitted", async () => {
    const dataRoot = await root();
    const manager = new SessionManager({ dataRoot, persist: true, agentFactory: mockAgentFactory });
    const session = await manager.createSession({
      resources: { skillIds: ["cat/a"], knowledgeBaseIds: ["local"], toolIds: ["browser"] },
    });

    // A replacement without skillIds clears that kind while keeping the others.
    const afterOne = await manager.updateSession(session.id, {
      resources: { knowledgeBaseIds: ["local"], toolIds: ["browser"] },
    });
    expect(afterOne?.resources?.skillIds).toBeUndefined();
    expect(afterOne?.resources?.knowledgeBaseIds).toEqual(["local"]);
    expect(afterOne?.resources?.toolIds).toEqual(["browser"]);
    const metaAfterOne = JSON.parse(
      await readFile(join(dataRoot, ".bp", session.id, "meta.json"), "utf8"),
    ) as { resources?: { skillIds?: string[]; knowledgeBaseIds?: string[] } };
    expect(metaAfterOne.resources?.skillIds).toBeUndefined();
    expect(metaAfterOne.resources?.knowledgeBaseIds).toEqual(["local"]);

    // An empty replacement returns the whole scope to "omitted = inherit".
    const cleared = await manager.updateSession(session.id, { resources: {} });
    expect(cleared?.resources).toBeUndefined();
    const metaCleared = JSON.parse(
      await readFile(join(dataRoot, ".bp", session.id, "meta.json"), "utf8"),
    ) as { resources?: unknown };
    expect(metaCleared.resources).toBeUndefined();

    // An explicit empty array now means "all available", not "none".
    const empty = await manager.updateSession(session.id, { resources: { skillIds: [] } });
    expect(empty?.resources).toBeUndefined();
    const metaEmpty = JSON.parse(
      await readFile(join(dataRoot, ".bp", session.id, "meta.json"), "utf8"),
    ) as { resources?: unknown };
    expect(metaEmpty.resources).toBeUndefined();
  });

  it("narrows built-in switches but never overrides a global off", () => {
    expect(toolTogglesForSession({ get_domain_knowledge_local: false }, {
      skillIds: [],
      knowledgeBaseIds: ["local"],
      datasetIds: [],
      toolIds: [],
      builtinToolIds: ["get_domain_knowledge_local", "skill_search"],
    })).toMatchObject({ get_domain_knowledge_local: false, skill_search: true });
    expect(filterMcpToolsForSession([
      { name: "mcp__a__x" },
      { name: "mcp__b__y" },
    ], { skillIds: [], knowledgeBaseIds: [], datasetIds: [], toolIds: ["b"] }))
      .toEqual([{ name: "mcp__b__y" }]);
  });

  it("persists resources across restore and applies an update to the next agent", async () => {
    const dataRoot = await root();
    const first = new SessionManager({ dataRoot, persist: true, agentFactory: mockAgentFactory });
    const session = await first.createSession({
      resources: { skillIds: ["cat/a"], knowledgeBaseIds: ["local"], datasetIds: [], toolIds: [] },
    });
    const stored = JSON.parse(await readFile(join(dataRoot, ".bp", session.id, "meta.json"), "utf8")) as {
      resources?: { skillIds?: string[] };
    };
    expect(stored.resources?.skillIds).toEqual(["cat/a"]);

    const seen: Parameters<typeof mockAgentFactory>[0][] = [];
    const restored = new SessionManager({ dataRoot, persist: true, agentFactory: captureFactory(seen) });
    await restored.restoreFromDisk();
    expect(restored.getSession(session.id)?.resources?.skillIds).toEqual(["cat/a"]);

    await restored.updateSession(session.id, { resources: { skillIds: ["cat/b"], toolIds: [] } });
    await restored.ensureAgent(session.id, "principal");
    const params = seen.find((entry) => entry.agentName === "principal")!;
    expect(params.systemTools.map((tool) => tool.name)).not.toContain("skill_search");
    expect(restored.getSession(session.id)?.resources?.skillIds).toEqual(["cat/b"]);
  });
});
