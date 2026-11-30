import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TraceNode } from "../contracts/backend";
import { formatTraceNodeTitle, formatTraceToolName } from "../components/session/traceLayout";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";

const t = (key: string, vars?: Record<string, string | number>) => key === "trace.node.tools" ? `${vars?.count} tools` : key;
const tEn = (key: string) => ({
  "trace.tool.read": "Read file",
  "trace.tool.bash": "Run command",
  "trace.tool.write": "Write file",
  "trace.tool.edit": "Edit file",
  "trace.tool.grep": "Search contents",
  "trace.tool.glob": "Find files",
  "trace.tool.ls": "List folder",
  "trace.tool.webSearch": "Search the web",
  "trace.tool.webFetch": "Read a web page",
}[key] ?? key);

describe("UX3 — readable trace node titles", () => {
  it("maps bare tool ids to plain-language labels", () => {
    expect(formatTraceNodeTitle("file_read", tEn)).toBe("Read file");
    expect(formatTraceNodeTitle("bash", tEn)).toBe("Run command");
    expect(formatTraceNodeTitle("grep", tEn)).toBe("Search contents");
  });

  it("keeps the meaningful object and hides internal JSON field names", () => {
    expect(formatTraceNodeTitle('file_read: {"path":"/data/place_cells.csv"}', tEn))
      .toBe("Read file · /data/place_cells.csv");
    expect(formatTraceNodeTitle('bash {"command":"python train.py --epochs 3"}', tEn))
      .toBe("Run command · python train.py --epochs 3");
    expect(formatTraceNodeTitle("read /workspace/notes.md", tEn))
      .toBe("Read file · /workspace/notes.md");
  });

  it("leaves an already-readable title unchanged", () => {
    expect(formatTraceNodeTitle("Analyze place-cell stability", tEn)).toBe("Analyze place-cell stability");
  });

  it("localizes known tool-call chips and moves unknown ids to technical details", () => {
    expect(formatTraceToolName("bash", tEn)).toBe("Run command");
    expect(formatTraceToolName("mcp__papershelf__search", tEn)).toBe("papershelf · search");
    expect(formatTraceToolName("custom_tool", tEn)).toBe("trace.tool.other");
  });

  it("shows the friendly title and keeps raw tool ids in technical details", () => {
    const node: TraceNode = {
      id: "n", title: 'file_read: {"path":"/data/place_cells.csv"}', type: "action", status: "completed",
      parents: [], artifacts: [], parentIds: [], childIds: [], toolCalls: ["bash"],
    };
    const html = renderToStaticMarkup(<TraceNodeDetail node={node} onSelectNode={() => {}} t={t} />);
    expect(html).toContain("trace.tool.read");
    expect(html).toContain('title="file_read: {&quot;path&quot;:&quot;/data/place_cells.csv&quot;}"');
    expect(html).toContain("trace.tool.bash");
    expect(html).not.toContain('title="bash"');
    expect(html.slice(html.indexOf("trace.details.technical"))).toContain("bash");
  });
});
