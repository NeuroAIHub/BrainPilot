import { describe, it, expect, vi } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceViewTabs } from "../components/shell/DesktopShell";
import { TraceBookmarks } from "../components/session/tracePosition";
import { ResearchProcess } from "../components/session/ResearchProcess";

vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));

vi.mock("../components/session/AgentTraceViews", () => ({
  TracePanel: () => <div data-panel="trace" />,
  AgentsPanel: () => <div data-panel="agents" />,
}));

// Renders the shell tabs to static markup (no jsdom in this monorepo — see vitest.config.ts)
// and asserts the presence/absence of the hidden-error badge (#278) and the
// existing trace-updated badge (#134). The onSelect callback is a spy since
// we're only checking layout, not interaction.

function render(props: {
  currentView: "chat" | "agents" | "trace";
  hiddenErrorsUnread: boolean;
  traceUnread: boolean;
}) {
  return renderToStaticMarkup(
    <WorkspaceViewTabs
      currentView={props.currentView}
      onSelect={vi.fn()}
      hiddenErrorsUnread={props.hiddenErrorsUnread}
      traceUnread={props.traceUnread}
      // Passthrough translator — we only assert on structural markup + aria labels.
      t={(k: string) => k}
    />,
  );
}

function renderPanel(currentView: "agents" | "trace", hiddenErrorsUnread = false, traceUnread = false) {
  // A server-only render never runs the first-visit effect.
  const panel = (
    <ResearchProcess
      currentView={currentView}
      onViewChange={vi.fn()}
      hiddenErrorsUnread={hiddenErrorsUnread}
      traceUnread={traceUnread}
      isActive
      sessionId="demo"
      traceBookmarks={new TraceBookmarks()}
    />
  );
  let root!: ReactTestRenderer;
  act(() => { root = create(panel); });
  try {
    const view = root.root;
    expect(view.findByProps({ "data-panel": "trace" })).toBeDefined();
    expect(view.findByType("summary").children).toEqual(["research.team.more"]);
    expect(view.findByType("details").findByProps({ "data-panel": "agents" })).toBeDefined();
    expect(view.findAllByType("button")).toHaveLength(0);
    return JSON.stringify(root.toJSON());
  } finally {
    act(() => root.unmount());
  }
}

// Both unread sources have distinct accessible status labels.
const AGENTS_BADGE = 'aria-label="shell.view.agentsHasErrors"';
const TRACE_BADGE = 'aria-label="shell.view.traceUpdated"';

describe("WorkspaceViewTabs — hidden-errors badge (issue #278)", () => {
  it("announces hidden agent errors on the research tab while viewing chat", () => {
    const html = render({ currentView: "chat", hiddenErrorsUnread: true, traceUnread: false });
    expect(html).toContain(AGENTS_BADGE);
    expect(html).not.toContain(TRACE_BADGE);
  });

  it("hides the dot once the user is on the Agents view (parent context will mark seen)", () => {
    // While already on the agents view the badge must not render even if
    // hiddenErrorsUnread is still true — the parent effect clears it on the
    // next tick, but during the same frame the tab hides its own dot to
    // avoid flashing.
    const html = render({ currentView: "agents", hiddenErrorsUnread: true, traceUnread: false });
    expect(html).not.toContain(AGENTS_BADGE);
  });

  it("hides the dot when there are no folded errors", () => {
    const html = render({ currentView: "chat", hiddenErrorsUnread: false, traceUnread: false });
    expect(html).not.toContain(AGENTS_BADGE);
  });

  it("announces both unread sources when trace updates and errors coexist", () => {
    const html = render({ currentView: "chat", hiddenErrorsUnread: true, traceUnread: true });
    expect(html).toContain(AGENTS_BADGE);
    expect(html).toContain(TRACE_BADGE);
  });

  it("announces trace updates independently (regression guard for #134)", () => {
    const html = render({ currentView: "chat", hiddenErrorsUnread: false, traceUnread: true });
    expect(html).not.toContain(AGENTS_BADGE);
    expect(html).toContain(TRACE_BADGE);
  });
});

describe("WorkspaceViewTabs — visible desktop labels", () => {
  it("keeps two visible tab labels and exposes one research page from either legacy entry", () => {
    const tabs = render({ currentView: "chat", hiddenErrorsUnread: false, traceUnread: false });
    expect(tabs).toContain('role="tablist"');
    expect(tabs.match(/role="tab"/g)).toHaveLength(2);
    for (const name of ["chat", "research"]) {
      expect(tabs).toContain('class="workspace-view-tab__label">shell.view.' + name + '<');
      expect(tabs).not.toContain('class="sr-only">shell.view.' + name + '<');
    }
    for (const entry of ["trace", "agents"] as const) {
      const panel = renderPanel(entry);
      expect(panel).not.toContain("research-process__switch");
      expect(panel).toContain('"aria-hidden":false');
    }
    expect(renderPanel("trace")).toBe(renderPanel("agents"));
  });

  it("no longer hides the tab names from sighted users", () => {
    const html = render({ currentView: "chat", hiddenErrorsUnread: false, traceUnread: false });
    expect(html).not.toContain('class="sr-only">shell.view.chat<');
  });

  it("selects research and suppresses both unread badges while the joint page is open", () => {
    for (const [view, agentUnread, traceUnread] of [
      ["agents", false, true], ["trace", true, false],
      ["agents", true, true], ["trace", true, true],
    ] as const) {
      const tabs = render({ currentView: view, hiddenErrorsUnread: agentUnread, traceUnread });
      const panel = renderPanel(view, agentUnread, traceUnread);
      expect(tabs).toContain('role="tablist"');
      expect(tabs.match(/role="tab"/g)).toHaveLength(2);
      expect(tabs.match(/aria-selected="true"/g)).toHaveLength(1);
      expect(tabs).toMatch(/<button[^>]*aria-selected="true"[^>]*title="shell.view.research"[^>]*>/);
      expect(tabs).toContain('class="workspace-view-tab__label">shell.view.research<');
      expect(tabs).not.toContain('workspace-view-tab__badge');
      expect(panel).not.toContain("research-process__switch");
      expect(panel).not.toContain("shell.view.agentsHasErrors");
      expect(panel).not.toContain("shell.view.traceUpdated");
      expect(tabs).not.toContain(AGENTS_BADGE);
      expect(tabs).not.toContain(TRACE_BADGE);
    }
    const both = render({ currentView: "chat", hiddenErrorsUnread: true, traceUnread: true });
    expect(both).toContain(AGENTS_BADGE);
    expect(both).toContain(TRACE_BADGE);
    expect(both.match(/class="workspace-view-tab__badge"/g)).toHaveLength(1);
    expect(both.match(/role="status"/g)).toHaveLength(2);
  });
});
