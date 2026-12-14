import { describe, expect, it } from "vitest";
import { BookOpen, FileText, GitBranch, Globe2, Search, Terminal, Wrench } from "lucide-react";
import { getActivityIcon, getToolCategory, getToolIcon, getTraceNodeIcon } from "../utils/traceIcons";

describe("trace icon mapping", () => {
  it("maps each tool family to one existing lucide icon", () => {
    expect(getToolIcon("search_web")).toBe(Search);
    expect(getToolIcon("tavily_search")).toBe(Globe2);
    expect(getToolIcon("grep")).toBe(Search);
    expect(getToolIcon("write_file")).toBe(FileText);
    expect(getToolIcon("bash")).toBe(Terminal);
    expect(getToolIcon("dispatch_task")).toBe(GitBranch);
    expect(getToolIcon("get_domain_knowledge_local")).toBe(BookOpen);
    expect(getToolIcon("mcp__preset-tavily__tavily_extract")).toBe(Globe2);
    expect(getToolIcon("unknown_tool")).toBe(Wrench);
  });

  it("keeps category matching case-insensitive", () => {
    expect(getToolCategory("BASH")).toBe("command");
    expect(getToolCategory("MCP__server__tool")).toBe("external");
    expect(getToolIcon(undefined)).toBe(Wrench);
  });

  it("uses the latest tool step for a folded activity row", () => {
    expect(getActivityIcon([
      { kind: "thinking" },
      { kind: "tool", toolName: "bash" },
      { kind: "tool", toolName: "mcp__server__read" },
    ])).toBe(Globe2);
  });

  it("maps Process node types through the same icon set", () => {
    expect(getTraceNodeIcon({ type: "session_start" })).not.toBe(Wrench);
    expect(getTraceNodeIcon({ type: "tool", metadata: { category: "search" } })).toBe(Search);
    expect(getTraceNodeIcon({ type: "tool", toolCalls: ["bash"] })).toBe(Terminal);
    expect(getTraceNodeIcon({ type: "delegation" })).toBe(GitBranch);
    expect(getTraceNodeIcon({ type: "subagent" })).toBe(GitBranch);
  });
});
