import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";
import { McpBridge } from "../mcp-bridge.js";
import type { AgentSessionFactory } from "../types.js";
import { createServer } from "../server.js";
import {
  filterMcpToolsForSession,
  isRouterSkillAllowed,
  resolveSessionResources,
  toolTogglesForSession,
} from "../session-resources.js";
import {
  selectedResourceChips,
  selectionFromResources,
  type SessionResourceCatalog,
} from "../../../web/src/components/chat/sessionResources.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bp-session-resources-empty-"));
  roots.push(dir);
  return dir;
}

async function writeSkill(base: string, category: string, name: string) {
  const dir = join(base, category, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n`, "utf8");
}

const MCP_TOOLS = [
  { name: "mcp__alpha__one", description: "", parameters: { type: "object" }, execute: async () => ({ content: [] }) },
  { name: "mcp__beta__two", description: "", parameters: { type: "object" }, execute: async () => ({ content: [] }) },
];

function mcpBridge(): McpBridge {
  return {
    connectAllWithStatus: async () => ({
      tools: MCP_TOOLS,
      connectedServers: ["alpha", "beta"],
      skippedServers: [],
      failures: [],
    }),
    close: async () => {},
  } as unknown as McpBridge;
}

async function writeMcpConfig(dataRoot: string): Promise<void> {
  await mkdir(join(dataRoot, "bp_template"), { recursive: true });
  await writeFile(join(dataRoot, "bp_template", "mcp_servers.json"), JSON.stringify({
    mcpServers: { alpha: { command: "alpha" }, beta: { command: "beta" } },
  }), "utf8");
}

function captureFactory(seen: Parameters<typeof mockAgentFactory>[0][]) {
  const factory: AgentSessionFactory = async (params) => {
    seen.push(params);
    return mockAgentFactory(params);
  };
  return factory;
}

function agentScope(params: Parameters<typeof mockAgentFactory>[0]) {
  return {
    skillPaths: params.skillPaths,
    systemTools: params.systemTools.map((tool) => tool.name).sort(),
  };
}

async function prepareDataRoot(): Promise<string> {
  const dataRoot = await root();
  const skills = join(dataRoot, "bp_template", "skills");
  const router = join(dataRoot, "bp_template", "skills-router");
  await writeSkill(skills, "cat", "a");
  await writeSkill(skills, "cat", "b");
  await writeSkill(router, "cat", "r");
  await writeMcpConfig(dataRoot);
  return dataRoot;
}

async function hashFile(path: string): Promise<string> {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

type CapturedParams = Parameters<typeof mockAgentFactory>[0];

function paramsFor(seen: CapturedParams[], sessionId: string): CapturedParams {
  const params = seen.find((entry) => entry.sessionId === sessionId && entry.agentName === "principal");
  if (!params) throw new Error(`no principal agent captured for ${sessionId}`);
  return params;
}

describe("empty resource scopes mean all available", () => {
  it("treats four empty kind arrays exactly like an omitted scope", async () => {
    const dataRoot = await prepareDataRoot();
    const seen: CapturedParams[] = [];
    const manager = new SessionManager({
      dataRoot,
      persist: false,
      agentFactory: captureFactory(seen),
      mcpBridge: mcpBridge(),
    });

    const empty = await manager.createSession({
      resources: { skillIds: [], knowledgeBaseIds: [], datasetIds: [], toolIds: [] },
    });
    const omitted = await manager.createSession({});
    expect(manager.getSession(empty.id)?.resources).toBeUndefined();

    await manager.ensureAgent(empty.id, "principal");
    await manager.ensureAgent(omitted.id, "principal");

    expect(agentScope(paramsFor(seen, empty.id))).toEqual(agentScope(paramsFor(seen, omitted.id)));
    expect(paramsFor(seen, empty.id).systemTools.map((tool) => tool.name))
      .toContain("get_domain_knowledge_local");
    expect(paramsFor(seen, empty.id).systemTools.map((tool) => tool.name))
      .toContain("mcp__alpha__one");
  });

  it("reads a legacy all-empty meta as no scope without rewriting the file", async () => {
    const dataRoot = await prepareDataRoot();
    const legacyId = "legacy-empty-scope";
    const metaDir = join(dataRoot, ".bp", legacyId);
    const metaPath = join(metaDir, "meta.json");
    await mkdir(metaDir, { recursive: true });
    await writeFile(metaPath, JSON.stringify({
      id: legacyId,
      title: "Legacy empty scope",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      lastActivityAt: 1,
      domainResources: "full",
      thinkingLevel: "medium",
      resources: { skillIds: [], knowledgeBaseIds: [], datasetIds: [], toolIds: [] },
    }, null, 2), "utf8");
    const beforeHash = await hashFile(metaPath);

    const seen: CapturedParams[] = [];
    const manager = new SessionManager({
      dataRoot,
      persist: true,
      agentFactory: captureFactory(seen),
      mcpBridge: mcpBridge(),
    });
    await manager.restoreFromDisk();
    expect(manager.getSession(legacyId)?.resources).toBeUndefined();

    const control = await manager.createSession({});
    await manager.ensureAgent(legacyId, "principal");
    await manager.ensureAgent(control.id, "principal");

    expect(agentScope(paramsFor(seen, legacyId))).toEqual(agentScope(paramsFor(seen, control.id)));
    expect(paramsFor(seen, legacyId).systemTools.map((tool) => tool.name))
      .toContain("mcp__beta__two");
    expect(await hashFile(metaPath)).toBe(beforeHash);
    expect((await readFile(metaPath, "utf8"))).toContain('"skillIds": []');
  });

  it("keeps builtinToolIds: [] as an explicit all-off switch", async () => {
    const dataRoot = await root();
    const seen: CapturedParams[] = [];
    const manager = new SessionManager({
      dataRoot,
      persist: false,
      agentFactory: captureFactory(seen),
    });
    expect(resolveSessionResources({ builtinToolIds: [] })).toEqual({ builtinToolIds: [] });

    const session = await manager.createSession({ resources: { builtinToolIds: [] } });
    expect(manager.getSession(session.id)?.resources).toEqual({ builtinToolIds: [] });
    await manager.ensureAgent(session.id, "principal");
    const names = paramsFor(seen, session.id).systemTools.map((tool) => tool.name);
    expect(names).not.toContain("skill_search");
    expect(names).not.toContain("get_domain_knowledge_local");
    expect(names).not.toContain("search_papers_local");
  });

  it("narrows skills while an empty tool list keeps every external tool", async () => {
    const dataRoot = await prepareDataRoot();
    const seen: CapturedParams[] = [];
    const manager = new SessionManager({
      dataRoot,
      persist: false,
      agentFactory: captureFactory(seen),
      mcpBridge: mcpBridge(),
    });

    const session = await manager.createSession({
      resources: { skillIds: ["cat/a"], toolIds: [] },
    });
    expect(manager.getSession(session.id)?.resources).toEqual({ skillIds: ["cat/a"] });
    await manager.ensureAgent(session.id, "principal");

    const params = paramsFor(seen, session.id);
    expect(params.skillPaths).toContain(join(dataRoot, "bp_template", "skills", "cat", "a"));
    expect(params.skillPaths).not.toContain(join(dataRoot, "bp_template", "skills", "cat", "b"));
    const names = params.systemTools.map((tool) => tool.name);
    expect(names).toContain("mcp__alpha__one");
    expect(names).toContain("mcp__beta__two");
  });

  it("returns no empty kind arrays from an update that sends an empty array", async () => {
    const manager = new SessionManager({ persist: false, agentFactory: mockAgentFactory });
    const app = createServer({ manager }).app;
    const created = await app.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resources: { skillIds: ["cat/a"] } }),
    });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };

    // The runtime route is PUT /sessions/:id (no PATCH route exists).
    const updated = await app.request(`/sessions/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resources: { skillIds: [] } }),
    });
    expect(updated.status).toBe(200);
    const body = await updated.json() as { resources?: Record<string, unknown> };
    expect(body.resources).toBeUndefined();
    expect("skillIds" in (body.resources ?? {})).toBe(false);

    const fetched = await (await app.request(`/sessions/${id}`)).json() as { resources?: Record<string, unknown> };
    expect("skillIds" in (fetched.resources ?? {})).toBe(false);
  });

  it("makes the picker's chip count and the runtime's allowed set agree per kind", () => {
    const uiCatalog: SessionResourceCatalog = {
      skills: [
        { id: "cat/a", name: "A", description: "", source: "builtin" },
        { id: "cat/b", name: "B", description: "", source: "builtin" },
      ],
      knowledgeBases: [{ id: "local", name: "Local", description: "", source: "builtin" }],
      datasets: [{ id: "ds1", name: "Dataset one", description: "", source: "builtin" }],
      tools: [
        { id: "alpha", name: "alpha", description: "", source: "installed" },
        { id: "beta", name: "beta", description: "", source: "installed" },
      ],
      loading: false,
      errors: {},
    };
    const shapes: Array<{ name: string; resources: Parameters<typeof selectionFromResources>[0] }> = [
      { name: "omitted", resources: {} },
      { name: "empty", resources: { skillIds: [], knowledgeBaseIds: [], datasetIds: [], toolIds: [] } },
      {
        name: "full set",
        resources: {
          skillIds: ["cat/a", "cat/b"],
          knowledgeBaseIds: ["local"],
          datasetIds: ["ds1"],
          toolIds: ["alpha", "beta"],
        },
      },
      {
        name: "proper subset",
        resources: {
          skillIds: ["cat/a"],
          knowledgeBaseIds: ["local"],
          datasetIds: ["ds1"],
          toolIds: ["alpha"],
        },
      },
    ];

    for (const { name, resources } of shapes) {
      const normalized = resolveSessionResources(resources);
      const selection = selectionFromResources(resources, uiCatalog);
      const chips = selectedResourceChips(selection, uiCatalog);
      const chipIds = (tab: string) => chips.filter((chip) => chip.tab === tab).map((chip) => chip.id).sort();

      const skillAllowed = ["cat/a", "cat/b"]
        .filter((id) => isRouterSkillAllowed(id, normalized?.skillIds ? new Set(normalized.skillIds) : undefined))
        .sort();
      const kbToggles = toolTogglesForSession(
        { get_domain_knowledge_local: true, search_papers_local: true },
        normalized,
      );
      const kbAllowed = kbToggles?.get_domain_knowledge_local === false ? [] : ["local"];
      const datasetAllowed = normalized?.datasetIds === undefined
        ? ["ds1"]
        : normalized.datasetIds.filter((id) => id === "ds1");
      const toolAllowed = filterMcpToolsForSession(MCP_TOOLS, normalized)
        .map((tool) => tool.name.replace(/^mcp__/, "").split("__")[0]!)
        .sort();

      const expected = (tab: string, all: string[]) => {
        const selected = chipIds(tab);
        return selected.length === 0 ? [...all].sort() : selected;
      };
      expect({ shape: name, kind: "skills", allowed: skillAllowed })
        .toEqual({ shape: name, kind: "skills", allowed: expected("skills", ["cat/a", "cat/b"]) });
      expect({ shape: name, kind: "knowledgeBases", allowed: kbAllowed })
        .toEqual({ shape: name, kind: "knowledgeBases", allowed: expected("knowledgeBases", ["local"]) });
      expect({ shape: name, kind: "datasets", allowed: [...datasetAllowed].sort() })
        .toEqual({ shape: name, kind: "datasets", allowed: expected("datasets", ["ds1"]) });
      expect({ shape: name, kind: "tools", allowed: toolAllowed })
        .toEqual({ shape: name, kind: "tools", allowed: expected("tools", ["alpha", "beta"]) });
    }
  });
});
