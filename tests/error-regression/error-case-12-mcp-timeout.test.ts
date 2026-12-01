/**
 * Error case 12 — an external MCP tool does not answer.
 *
 * The hung tool must become a normal isError result ("暂时不可用") so the rest
 * of the turn continues; a second MCP tool on the same server still works.
 */
import { describe, expect, it } from "vitest";
import { McpBridge, MCP_TOOL_CALL_TIMEOUT_MS, type McpClientLike } from "../../packages/runtime/src/mcp-bridge";

function fakeClient(): McpClientLike {
  return {
    listTools: async () => ({
      tools: [
        { name: "slow", description: "hangs", inputSchema: { type: "object" } },
        { name: "fast", description: "works", inputSchema: { type: "object" } },
      ],
    }),
    callTool: async ({ name }) => {
      if (name === "slow") {
        const error = new Error("Request timed out") as Error & { code: number };
        error.code = -32001;
        throw error;
      }
      return { content: [{ type: "text", text: "fast ok" }], isError: false };
    },
    close: async () => {},
  };
}

describe("error-case-12 MCP timeout", () => {
  it("marks the timed-out tool unavailable and keeps the other tool usable", async () => {
    // Product rule: a hung external tool is bounded at 10 s, not minutes.
    expect(MCP_TOOL_CALL_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    const bridge = new McpBridge(async () => fakeClient());
    const [slow, fast] = await bridge.connectAll({ mcpServers: { web: { command: "x" } } });
    expect(slow?.name).toBe("mcp__web__slow");
    expect(fast?.name).toBe("mcp__web__fast");

    const timedOut = await slow!.execute({});
    expect(timedOut.isError).toBe(true);
    expect(timedOut.content.map((part) => part.text).join("")).toContain("暂时不可用");
    expect(timedOut.content.map((part) => part.text).join("")).not.toContain("Request timed out");

    const healthy = await fast!.execute({});
    expect(healthy.isError).toBe(false);
    expect(healthy.content[0]!.text).toBe("fast ok");
  });
});
