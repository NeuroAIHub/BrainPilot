import { describe, expect, it, vi } from "vitest";
import type { SystemTool } from "../types.js";
import {
  CONSECUTIVE_FAILURE_LIMIT,
  DUPLICATE_CALL_NOTICE,
  TOOL_CIRCUIT_OPEN_MESSAGE,
  ToolCallGuard,
  isCacheableTool,
  stableStringify,
  toolFingerprint,
} from "../tool-call-guard.js";

function tool(name: string, execute: SystemTool["execute"]): SystemTool {
  return { name, description: name, parameters: { type: "object" }, execute };
}

describe("tool fingerprint", () => {
  it("normalizes key order, string whitespace, and volatile keys", () => {
    expect(stableStringify({ b: 1, a: " x ", timestamp: 1 }))
      .toBe(stableStringify({ a: "x", b: 1, timestamp: 2 }));
    expect(toolFingerprint("mcp__x__y", { q: "a", n: 1 }))
      .toBe(toolFingerprint("MCP__X__Y", { n: 1, q: " a " }));
  });

  it("only caches read-only lookups and MCP tools", () => {
    expect(isCacheableTool("mcp__tavily__tavily_extract")).toBe(true);
    expect(isCacheableTool("skill_search")).toBe(true);
    expect(isCacheableTool("complete_task")).toBe(false);
    expect(isCacheableTool("write")).toBe(false);
    expect(isCacheableTool("dispatch_task")).toBe(false);
  });
});

describe("ToolCallGuard", () => {
  it("executes the first call and returns the cached result on the second identical call", async () => {
    const execute = vi.fn(async () => ({ content: [{ type: "text" as const, text: "hit" }] }));
    const guard = new ToolCallGuard();
    const wrapped = guard.wrap(tool("mcp__web__search", execute), "librarian");

    const first = await wrapped.execute({ q: "theta", limit: 3 });
    const second = await wrapped.execute({ limit: 3, q: " theta " });

    expect(first.content[0]!.text).toBe("hit");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(second.content[0]!.text).toContain("hit");
    expect(second.content[0]!.text).toContain(DUPLICATE_CALL_NOTICE);
  });

  it("opens the circuit after two consecutive failures and never executes again", async () => {
    const execute = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "timeout" }],
      isError: true,
    }));
    const guard = new ToolCallGuard();
    const wrapped = guard.wrap(tool("mcp__web__extract", execute), "librarian");

    expect((await wrapped.execute({ url: "a" })).isError).toBe(true);
    expect((await wrapped.execute({ url: "b" })).isError).toBe(true);
    expect(guard.isCircuitOpen("librarian", "mcp__web__extract")).toBe(true);
    const shorted = await wrapped.execute({ url: "c" });
    expect(shorted.isError).toBe(true);
    expect(shorted.content[0]!.text).toBe(TOOL_CIRCUIT_OPEN_MESSAGE);
    expect(execute).toHaveBeenCalledTimes(CONSECUTIVE_FAILURE_LIMIT);
  });

  it("resets the failure streak after a success and isolates agents", async () => {
    let attempt = 0;
    const execute = vi.fn(async () => {
      attempt += 1;
      return {
        content: [{ type: "text" as const, text: attempt === 1 ? "fail" : "ok" }],
        ...(attempt === 1 ? { isError: true } : {}),
      };
    });
    const guard = new ToolCallGuard();
    const wrapped = guard.wrap(tool("mcp__web__search", execute), "librarian");
    await wrapped.execute({ q: "1" });
    await wrapped.execute({ q: "2" }); // success resets
    await wrapped.execute({ q: "3" });
    expect(guard.isCircuitOpen("librarian", "mcp__web__search")).toBe(false);
    expect(guard.isCircuitOpen("engineer", "mcp__web__search")).toBe(false);
  });

  it("never caches a mutation tool", async () => {
    const execute = vi.fn(async () => ({ content: [{ type: "text" as const, text: "done" }] }));
    const guard = new ToolCallGuard();
    const wrapped = guard.wrap(tool("complete_task", execute), "librarian");
    await wrapped.execute({ task_id: "t", reply: "x" });
    await wrapped.execute({ task_id: "t", reply: "x" });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
