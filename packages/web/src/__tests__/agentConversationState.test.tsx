import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentsPanel } from "../components/session/AgentTraceViews";

const state = vi.hoisted(() => ({
  currentSession: null as { id: string; title: string } | null,
  agents: [] as Array<{ name: string; status: string }>,
  messages: [] as Array<Record<string, unknown>>,
  tasks: [], subagents: [], agentFilters: {}, messageFilters: [], hiddenErrorsCount: 0,
  startDraftSession: vi.fn(), setCurrentView: vi.fn(),
}));
vi.mock("../contexts/SessionContext", () => ({ useSessions: () => state }));
vi.mock("../i18n/useT", async () => {
  const { translate } = await import("../i18n/translate");
  return { useT: () => (key: string) => translate("zh-CN", key) };
});

let root: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  state.currentSession = null;
  state.agents = [];
  state.messages = [];
  vi.clearAllMocks();
});

function clickAction() {
  act(() => { root = create(<AgentsPanel />); });
  act(() => root!.root.findByType("button").props.onClick());
}

describe("Agents panel with and without a conversation", () => {
  it("offers a new conversation when none is selected", () => {
    const html = renderToStaticMarkup(<AgentsPanel />);
    expect(html).toContain("暂无对话");
    expect(html).toContain("新建对话");
    clickAction();
    expect(state.startDraftSession).toHaveBeenCalledOnce();
    expect(state.setCurrentView).toHaveBeenCalledWith("chat");
  });

  it.each(["no agents yet", "principal", "principal read"])("opens the same conversation's process for %s", (mode) => {
    state.currentSession = { id: "existing", title: "example" };
    if (mode !== "no agents yet") state.agents = [{ name: "principal", status: "idle" }];
    if (mode === "principal read") state.messages = [{ kind: "tool", agent: "principal", toolName: "read" }];
    const html = renderToStaticMarkup(<AgentsPanel />);
    expect(html).not.toContain("暂无对话");
    expect(html).toContain("查看过程");
    clickAction();
    expect(state.setCurrentView).toHaveBeenCalledWith("trace");
    expect(state.startDraftSession).not.toHaveBeenCalled();
  });

  it("still draws an agent network for delegated work", () => {
    state.currentSession = { id: "team", title: "example" };
    state.agents = [{ name: "principal", status: "idle" }, { name: "librarian", status: "idle" }];
    state.messages = [{
      kind: "tool", agent: "principal", toolName: "dispatch_task",
      toolInput: JSON.stringify({ to: "librarian", content: "Review evidence" }), timestamp: 1,
    }];
    const html = renderToStaticMarkup(<AgentsPanel />);
    expect(html).toContain("agent-network__node");
    expect(html).not.toContain("agent-network--empty");
  });
});
