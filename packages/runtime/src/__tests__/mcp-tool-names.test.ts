import { describe, expect, it, vi } from "vitest";
import { McpBridge } from "../mcp-bridge.js";
import { makeMcpHistoryExt, mcpToolName, needsMcpHistoryProjection } from "../mcp-tool-names.js";
import { filterMcpToolsForSession, resolveSessionResources } from "../session-resources.js";
import { ToolCallGuard } from "../tool-call-guard.js";

const valid = /^[A-Za-z0-9_-]{1,64}$/;

function fixture(entries: Record<string, string[]>) {
  const calls: Array<{ server: string; name: string; args: Record<string, unknown> }> = [];
  const bridge = new McpBridge(async (server) => ({
    listTools: async () => ({ tools: entries[server]!.map((name) => ({ name })) }),
    callTool: async ({ name, arguments: args }) => {
      calls.push({ server, name, args });
      return { content: [{ type: "text", text: JSON.stringify([server, name]) }], isError: args.fail === true };
    },
    close: async () => {},
  }));
  const connect = () => bridge.connectAll({
    mcpServers: Object.fromEntries(Object.keys(entries).map((server) => [server, { command: "fixture" }])),
  });
  return { calls, connect, bridge };
}

describe("MCP provider names", () => {
  it("bounds long server and tool combinations, including trailing line breaks", () => {
    for (const length of [63, 64, 65]) {
      const name = "x".repeat(length - "mcp__s__".length);
      const raw = "mcp__s__" + name;
      const mapped = mcpToolName("s", name);
      expect(mapped).toMatch(valid);
      expect(mapped === raw).toBe(length <= 64);
    }
    expect(mcpToolName("a".repeat(100), "b".repeat(100))).toHaveLength(64);
    for (const invalid of ["line\n", "\r\n", "line\r", "x\u2028", "x\u2029", "a\u0000b"]) {
      const id = mcpToolName("server", invalid);
      expect(id).toMatch(valid);
      expect(id).not.toBe("mcp__server__" + invalid);
    }
  });

  it("preserves valid names through 64 characters and separates equivalent slugs", async () => {
    const atLimit = "a".repeat(56);
    const names = ["Lookup-1", "a_b", atLimit, atLimit + "a", "a.b", "a b", "a-b", "a/b", "  ", "", "检索", "＊", "*"];
    const { connect, calls } = fixture({ x: names });
    const tools = await connect();
    const ids = tools.map((tool) => tool.name);
    expect(ids.slice(0, 3)).toEqual(["mcp__x__Lookup-1", "mcp__x__a_b", "mcp__x__" + atLimit]);
    expect(ids[2]).toHaveLength(64);
    expect(new Set(ids).size).toBe(names.length);
    for (const id of ids) expect(id).toMatch(valid);
    await Promise.all(tools.map((tool, i) => tool.execute({ i })));
    expect(calls).toEqual(names.map((name, i) => ({ server: "x", name, args: { i } })));
    const restarted = await fixture({ x: [...names].reverse() }).connect();
    expect(restarted.map((tool) => tool.name).reverse()).toEqual(ids);
  });

  it("keeps exact server scopes and dispatch when a legacy split was ambiguous", async () => {
    const entries = { a: ["b__c", "_find"], a__b: ["c"], a_: ["find"], "a.b": ["c"], "检索": ["c"] };
    const { connect, calls } = fixture(entries);
    const tools = await connect();
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(6);
    for (const [server, names] of Object.entries(entries)) {
      const selected = filterMcpToolsForSession(tools, resolveSessionResources({ toolIds: [server] }));
      expect(selected).toHaveLength(names.length);
      const results = await Promise.all(selected.map((tool) => tool.execute({ server })));
      expect(results.map((r) => r.content[0]!.text)).toEqual(names.map((name) => JSON.stringify([server, name])));
    }
    expect(calls.every((call) => call.server === call.args.server)).toBe(true);
    expect(filterMcpToolsForSession(tools, { toolIds: ["other"] })).toEqual([]);
    expect(filterMcpToolsForSession(tools, resolveSessionResources({ toolIds: [] }))).toEqual(tools);
    const alias = tools.at(-1)!.name;
    expect(filterMcpToolsForSession([{ name: alias }], { toolIds: [alias.slice(5)] })).toEqual([]);
    expect(filterMcpToolsForSession([{ name: "custom" }], { toolIds: ["a"] })).toEqual([{ name: "custom" }]);
  });

  it("keeps old client closures across refreshes and isolates duplicate names", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const entries = { x: ["lookup", "lookup", "old.name"], y: ["lookup"] };
      const { connect, calls } = fixture(entries);
      const old = await connect();
      expect(old.map((t) => t.name)).toEqual([mcpToolName("x", "old.name"), "mcp__y__lookup"]);
      expect(warn).toHaveBeenCalledOnce();
      entries.x = ["new.name"];
      const next = await connect();
      await Promise.all([old[0]!.execute({}), next[0]!.execute({})]);
      expect(calls.map((call) => call.name)).toEqual(["old.name", "new.name"]);
    } finally {
      warn.mockRestore();
    }
  });

  it("separates case-sensitive MCP results and circuit breakers", async () => {
    const guard = new ToolCallGuard({ failureLimit: 1 });
    const { connect, calls } = fixture({ x: ["Search", "search"], X: ["search"] });
    const tools = (await connect()).map((tool) => guard.wrap(tool, "principal"));
    for (const tool of tools) await tool.execute({ q: "same" });
    expect(calls).toHaveLength(3);
    await tools[0]!.execute({ fail: true });
    expect(tools.map((t) => guard.isCircuitOpen("principal", t.name))).toEqual([true, false, false]);
    await tools[1]!.execute({ q: "same" });
    expect(calls).toHaveLength(4);
  });
});

function replay(name: string, allowed: string[]) {
  const messages = [
    { role: "assistant", content: [{ type: "toolCall", id: "call", name, arguments: { q: "unchanged" } }] },
    { role: "toolResult", toolCallId: "call", toolName: name, content: [{ type: "text", text: "result" }] },
  ];
  const before = structuredClone(messages);
  let result: typeof messages | undefined;
  makeMcpHistoryExt(allowed)({
    on: (_, callback) => { result = callback({ messages }).messages as typeof messages; },
  });
  expect(messages).toEqual(before);
  const next = result![1]!.toolName!;
  expect(result).toEqual([
    { ...messages[0], content: [{ ...messages[0]!.content[0], name: next }] },
    { ...messages[1], toolName: next },
  ]);
  return next;
}

describe("MCP request-only history projection", () => {
  it("bypasses the hook for new sessions and ordinary or already-safe histories", () => {
    expect(needsMcpHistoryProjection({ getBranch: () => [] })).toBe(false);
    for (const name of ["read", "custom.name", "mcp__x__valid", "mcp__x__paper.search"]) {
      const message = { role: "assistant", content: [{ type: "toolCall", name }] };
      expect(needsMcpHistoryProjection({ getBranch: () => [{ type: "message", message }] }))
        .toBe(name === "mcp__x__paper.search");
    }
  });

  it("restores known aliases and never changes ordinary calls or the stored transcript", () => {
    const alias = mcpToolName("x", "paper.search");
    expect(replay("mcp__x__paper.search", [alias])).toBe(alias);
    expect(replay(alias, [alias])).toBe(alias);
    expect(replay("custom.name", [])).toBe("custom.name");
    expect(replay("mcp__x__valid", [])).toBe("mcp__x__valid");
  });

  it("does not bind a removed, restricted, or ambiguous old tool to another server", () => {
    const name = "mcp__x__paper.search";
    const history = replay(name, []);
    expect(history).toMatch(valid);
    expect(history).toMatch(/^mcp__history_/);
    expect(replay(name, [mcpToolName("y", "paper.search")])).toBe(history);
    const alternatives = [mcpToolName("x__a", "paper.search"), mcpToolName("x", "a__paper.search")];
    expect(alternatives).not.toContain(replay("mcp__x__a__paper.search", alternatives));
    expect(replay(name, [mcpToolName("x", "paper.search")])).toBe(mcpToolName("x", "paper.search"));
  });
});
