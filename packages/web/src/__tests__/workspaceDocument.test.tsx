import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MarkdownMessage } from "../components/chat/MarkdownMessage";
import { documentFileTarget } from "../components/chat/workspaceFileLink";
import { FilePreviewView } from "../components/files/FilePreviewView";

vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));

const path = "/workspace/paired-theta-v1/report.md";
function preview(text: string, sessionId = "session-a") {
  return renderToStaticMarkup(<FilePreviewView
    name="report.md" renderMarkdown source={{ kind: "text", text }}
    workspaceDocument={{ path, sessionId, open: vi.fn() }} t={k => k} />);
}

describe("workspace report references", () => {
  it("uses the report's directory for scripts, summary and nested PNGs", () => {
    const html = preview("[summary](figure.csv) [code](./deliver.py#L8) ![plot](images/chart.png)");
    expect(html).toContain('href="/sessions/session-a/files?path=%2Fworkspace%2Fpaired-theta-v1%2Ffigure.csv"');
    expect(html).toContain('href="/sessions/session-a/files?path=%2Fworkspace%2Fpaired-theta-v1%2Fdeliver.py#L8"');
    expect(html).toContain("workspace-plot--loading");
    expect(html).not.toContain('src="images/chart.png"');
    expect(preview("[code](./deliver.py)", "session-b")).toContain("/sessions/session-b/files?");
  });

  it("decodes exactly once and does not reinterpret characters in the document's directory", () => {
    expect(documentFileTarget("/workspace/100% done/报告.md", "./data/a%20b%23%E7%94%B2.csv"))
      .toEqual({ path: "/workspace/100% done/data/a b#甲.csv" });
    expect(documentFileTarget("/data/report.md", "figure.png")).toBeNull();
  });

  it.each(["../x.png", "dir/../x", "%2e%2e/x", "%252e%252e/x", "foo%2fbar", "foo%5cbar",
    "a\\b", ".attachments/private", "bad%0afile", "//elsewhere/x.png", "data:text/html,test",
    "https://example.org/foo", "/api/secrets", "/workspace/elsewhere", "/data/example",
    "/sessions/other/files?path=/workspace/a", "file.csv?key=a", "x%zz"])("rejects %s", href => {
    expect(documentFileTarget(path, href)).toBeNull();
  });

  it("does not auto-load external images or create a workspace route for unsafe references", () => {
    const html = preview("![one](https://example.org/a.png) ![two](../a.png) [unsafe](%2e%2e/a) [ref](https://example.org/paper)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("workspace-plot");
    expect(html).not.toContain("/sessions/");
    expect(html).toContain('href="https://example.org/paper" rel="noreferrer noopener"');
  });

  it("leaves ordinary chat links rooted at the current workspace", () => {
    const html = renderToStaticMarkup(<MarkdownMessage workspaceFileSessionId="s"
      content="[report](paired-theta-v1/report.md) ![plot](figure.png)" />);
    expect(html).toContain("/sessions/s/files?path=%2Fworkspace%2Fpaired-theta-v1%2Freport.md");
    expect(html).not.toContain("workspace-plot");
  });
});

describe("assistant relative PNG references", () => {
  const image = "![Paired plot](paired-theta-v1/figure.png)";
  it("offers the session link only after streaming, with no image request", () => {
    const open = vi.fn();
    const render = (streaming: boolean) => renderToStaticMarkup(<MarkdownMessage
      content={image} workspaceFileSessionId="session-b" onOpenWorkspaceFile={open}
      streaming={streaming} showWorkspacePlots={!streaming} />);
    expect(render(true)).not.toMatch(/<img|href=/);
    expect(render(false)).toContain('href="/sessions/session-b/files?path=%2Fworkspace%2Fpaired-theta-v1%2Ffigure.png"');
    expect(render(false)).not.toMatch(/<img|workspace-plot/);
    expect(open).not.toHaveBeenCalled();
  });
  it("preserves explicit workspace plots and external images", () => {
    const html = renderToStaticMarkup(<MarkdownMessage
      content="![plot](/workspace/plot.png) ![public](https://example.org/public.png)"
      workspaceFileSessionId="s" onOpenWorkspaceFile={vi.fn()} showWorkspacePlots />);
    expect(html).toContain("workspace-plot--loading");
    expect(html).toContain('src="https://example.org/public.png"');
  });
});
