import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResearchProcess } from "../components/session/ResearchProcess";
import { ResearchAgentSummary } from "../components/session/ResearchAgentSummary";
import { ResearchTeamBar } from "../components/session/ResearchTeamBar";
import { withEpisodeGroups } from "../components/session/AgentTraceViews";
import type { TraceNode } from "../contracts/backend";
import { TraceBookmarks } from "../components/session/tracePosition";
import { TraceGraphView } from "../components/session/TraceGraphView";
import { TraceNodeDetail } from "../components/session/TraceNodeDetail";

const session = vi.hoisted(() => ({
  currentSession: { id: "a", title: "Review" },
  agents: ["principal", "analyst", "auditor"].map((name) => ({ name, status: "idle" })),
  agentFilters: {}, messageFilters: [], tasks: [], subagents: [], hiddenErrorsCount: 0,
  messages: ["analyst", "auditor"].map((to, index) => ({
    kind: "tool", agent: "principal", toolName: "dispatch_task",
    toolInput: JSON.stringify({ to, content: "Review" }), timestamp: 1 + index,
  })),
  currentTrace: {
    schemaVersion: "2.0", revision: 1, meta: { sessionId: "a" }, dependencies: [], episodes: [], artifacts: [],
    nodes: ["principal", "analyst", "analyst"].map((agent, index) => ({
      id: "step-" + index, title: "Review " + index, agent, type: "task", status: "completed",
      parents: [], parentIds: [], childIds: [], toolCalls: [], artifacts: [],
    })),
  },
  refreshTrace: vi.fn(), setCurrentView: vi.fn(),
}));
vi.mock("../contexts/SessionContext", () => ({ useSessions: () => session }));
vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("../components/session/TraceGraphView", () => ({ TraceGraphView: () => <div /> }));
vi.mock("../components/session/TraceNodeDetail", () => ({ TraceNodeDetail: () => <div /> }));
vi.mock("../components/session/AuditReportsPanel", () => ({ AuditReportsPanel: () => null }));

let root: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.clearAllMocks();
});

function show(view: "chat" | "trace" | "agents", bookmarks: TraceBookmarks, sessionId = "a", select = vi.fn()) {
  session.currentSession.id = sessionId;
  session.currentTrace.meta.sessionId = sessionId;
  const props = {
    currentView: view, isActive: view !== "chat", sessionId, traceBookmarks: bookmarks,
    hiddenErrorsUnread: false, traceUnread: false, onViewChange: vi.fn(), onSelectArtifact: select,
  };
  const next = <ResearchProcess key={sessionId} {...props} />;
  act(() => {
    if (root) root.update(next);
    else root = create(next);
  });
}

function graph() {
  return root!.root.findByType(TraceGraphView);
}

function hidden(node: ReactTestInstance): boolean {
  for (let p: ReactTestInstance | null = node; p; p = p.parent) {
    if (p.props.hidden || p.props["aria-hidden"] === true || p.props["aria-hidden"] === "true"
      || p.props.style?.display === "none" || p.props.className?.split(" ").includes("is-hidden")) return true;
  }
  return false;
}

describe("ResearchProcess with both panels", () => {
  it.each(["trace", "agents"] as const)("opens the joint view from %s and pauses in chat", (entry) => {
    const bookmarks = new TraceBookmarks();
    const select = vi.fn();
    show("chat", bookmarks);
    expect(root!.toJSON()).toBeNull();
    show(entry, bookmarks, "a", select);
    const canvas = graph();
    expect(hidden(canvas)).toBe(false);
    const team = root!.root.findByType(ResearchTeamBar);
    expect(hidden(team)).toBe(false);
    expect(team.findByProps({ role: "group" }).props["aria-label"]).toBe("research.team.toolbar");
    expect(root!.root.findByProps({ "aria-label": "trace.aria.graph" }).props.role).toBe("group");
    expect(team.props.selectedNode?.id).toBe(canvas.props.selectedNodeId);
    expect(canvas.props.onViewportChange).toBeTypeOf("function");
    expect(JSON.stringify(root!.toJSON())).not.toContain("research-process__switch");
    act(() => root!.root.findByType(TraceNodeDetail).props.onSelectArtifact("results/figure.svg"));
    expect(select).toHaveBeenCalledExactlyOnceWith("results/figure.svg");
    show(entry === "trace" ? "agents" : "trace", bookmarks);
    expect(graph()).toBe(canvas);
    expect(root!.root.findByType(ResearchTeamBar)).toBe(team);
    show("chat", bookmarks);
    expect(hidden(canvas)).toBe(true);
    expect(hidden(team)).toBe(true);
    expect(canvas.props.onViewportChange).toBeUndefined();
    show(entry, bookmarks);
    expect(graph()).toBe(canvas);
    expect(canvas.props.onViewportChange).toBeTypeOf("function");
  });

  it("links each assistant only to its visible steps, including after manual navigation", () => {
    show("trace", new TraceBookmarks());
    const team = root!.root.findByType(ResearchTeamBar);
    const agent = (name: string) => team.findAllByType("button").find(
      (button) => button.props.title === name,
    )!;
    act(() => agent("analyst").props.onClick());
    expect(graph().props.selectedNodeId).toBe("step-1");
    expect(agent("analyst").props["aria-pressed"]).toBe(true);
    expect(root!.root.findByType(ResearchAgentSummary).props.selectedNode.id).toBe("step-1");
    act(() => graph().props.onSelectNode("step-2"));
    expect(team.props.selectedNode.id).toBe("step-2");
    act(() => agent("analyst").props.onClick());
    expect(graph().props.selectedNodeId).toBe("step-1");
    act(() => agent("chat.agent.auditor").props.onClick());
    expect(graph().props.selectedNodeId).toBe("step-1");
    expect(agent("chat.agent.auditor").props["aria-pressed"]).toBe(true);
    expect(graph().props.highlightedAgent).toBe("auditor");
    expect(root!.root.findByType(ResearchAgentSummary).props.name).toBe("auditor");
    expect(root!.root.findAllByType(TraceNodeDetail)).toHaveLength(0);
    act(() => graph().props.onSelectNode("step-0"));
    expect(graph().props.highlightedAgent).toBe("principal");
    expect(agent("chat.agent.auditor").props["aria-pressed"]).toBe(false);
    act(() => agent("analyst").props.onClick());
    act(() => root!.root.findByType(TraceNodeDetail).props.onSelectNode("step-0"));
    expect(graph().props.highlightedAgent).toBe("principal");
    expect(session.setCurrentView).not.toHaveBeenCalled();
  });

  it("handles an empty session gaining its first participant and becoming empty again", () => {
    const { agents, messages } = session;
    const agentNode: TraceNode = {
      id: "first", agent: "analyst", title: "Review", type: "task", status: "completed",
      parents: [], parentIds: [], childIds: [], artifacts: [], toolCalls: [],
    };
    const bar = (nodes: TraceNode[]) => (
      <ResearchTeamBar nodes={nodes} selectedNode={nodes[0] ?? null} onFocusNode={vi.fn()} onInspect={vi.fn()} />
    );
    try {
      session.agents = [];
      session.messages = [];
      act(() => { root = create(bar([])); });
      expect(root!.toJSON()).toBeNull();
      act(() => root!.update(bar([agentNode])));
      expect(root!.root.findByProps({ title: "analyst" }).props["aria-pressed"]).toBe(true);
      act(() => root!.update(bar([])));
      expect(root!.toJSON()).toBeNull();
    } finally {
      session.agents = agents;
      session.messages = messages;
    }
  });

  it("does not treat Host or a collapsed episode as an assistant or a focus target", () => {
    const base: TraceNode = {
      id: "start", agent: "host", title: "Start", type: "session_start", status: "completed",
      parents: [], parentIds: [], childIds: [], artifacts: [], toolCalls: [],
    };
    const nodes = withEpisodeGroups([
      base, { ...base, id: "nested", type: "task", agent: "analyst", primaryEpisodeId: "review" },
    ], [{ id: "review", title: "Review" }], true);
    const episode = nodes.find((node) => node.id === "episode:review")!;
    expect(episode.agent).toBeUndefined();
    const focus = vi.fn();
    const inspect = vi.fn();
    act(() => {
      root = create(<ResearchTeamBar nodes={nodes} selectedNode={episode} onFocusNode={focus} onInspect={inspect} />);
    });
    const buttons = root!.root.findAllByType("button");
    expect(buttons.some((button) => ["host", "episode:review", "trace.origin.system"].includes(button.props.title))).toBe(false);
    const analyst = buttons.find((button) => button.props.title === "analyst")!;
    act(() => analyst.props.onClick());
    expect(inspect).toHaveBeenCalledWith("analyst");
    expect(focus).not.toHaveBeenCalled();
  });

  it("restores the session bookmark before first mount and isolates the next session", () => {
    const bookmarks = new TraceBookmarks();
    const point = { selectedNodeId: "step-1", direction: "TB" as const, zoom: 1.2, scrollLeft: 24, scrollTop: 560 };
    bookmarks.get("a")!.current = point;
    show("agents", bookmarks, "a");
    expect(graph().props.initialPosition).toEqual(point);
    expect(graph().props.selectedNodeId).toBe("step-1");
    expect(graph().props.zoom).toBe(1.2);
    show("trace", bookmarks, "b");
    expect(graph().props.initialPosition).toBeUndefined();
    expect(graph().props.selectedNodeId).toBe("step-0");
    show("trace", bookmarks, "a");
    expect(graph().props.initialPosition).toEqual(point);
  });
});
