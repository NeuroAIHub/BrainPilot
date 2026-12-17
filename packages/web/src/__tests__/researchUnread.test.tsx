import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HIDE_NON_FATAL_AGENT_ERRORS } from "../contexts/messageFilters";
import { SessionProvider, useSessions } from "../contexts/SessionContext";

const stream = vi.hoisted(() => ({
  connectSession: vi.fn(), disconnectSession: vi.fn(), connections: new Map(),
  queueRef: { current: new Map<string, unknown[]>() }, tick: 0,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ isAuthReady: true }) }));
vi.mock("../contexts/SandboxContext", () => ({ useSandbox: () => ({ currentSandbox: null }) }));
vi.mock("../contexts/SSEContext", () => ({ useSSE: () => stream }));
vi.mock("../utils/api", async (original) => {
  const actual = await original<typeof import("../utils/api")>();
  return { ...actual, api: { ...actual.api, sessions: {
    list: async () => ["s", "other"].map(id => ({ id, title: id, createdAt: "2026-10-02", updatedAt: "2026-10-02" })),
    state: async () => ({ agents: [], subagents: [] }),
    getHistory: async () => ({ events: [], total: 0, truncated: false }),
    getTrace: async () => null,
  } } };
});

let current: ReturnType<typeof useSessions>;
let root: ReactTestRenderer;
function Probe() {
  current = useSessions();
  return null;
}
const view = () => <SessionProvider><Probe /></SessionProvider>;
async function receive(revision: number, expectedHidden = revision) {
  stream.queueRef.current.set("s", [
    { type: "CUSTOM", sessionId: "s", name: "trace_delta",
      value: { schemaVersion: "2.0", op: "patch", revision, nodes: [] } },
    { type: "system_message", sessionId: "s", id: "warning-" + revision,
      level: "warning", message: "Retry " + revision },
  ]);
  stream.tick++;
  await act(async () => { root.update(view()); });
  expect(current.currentTrace?.revision).toBe(revision);
  expect(current.messages.filter((message) => message.systemMessage?.level === "warning")).toHaveLength(revision);
  expect(current.hiddenErrorsCount).toBe(expectedHidden);
}

beforeEach(async () => {
  stream.queueRef.current.clear();
  stream.tick = 0;
  await act(async () => { root = create(view()); });
  expect(current.currentSession?.id).toBe("s");
});
afterEach(() => { act(() => root.unmount()); });

describe("Unread activity in the joint research view", () => {
  it("preserves both sessions when a batch interleaves current and background warnings", async () => {
    act(() => current.setCurrentView("trace"));
    const warning = (sessionId: string, id: string) => ({
      type: "system_message", sessionId, id, level: "warning", message: id,
    });
    stream.queueRef.current.set("s", [warning("s", "first"), warning("other", "elsewhere"), warning("s", "last")]);
    stream.tick++;
    await act(async () => { root.update(view()); });
    expect(current.messages.map((message) => message.content)).toEqual(["first", "last"]);
    expect(current.hiddenErrorsCount).toBe(2);
    expect(current.hiddenErrorsUnread).toBe(false);
    await act(async () => current.selectSession("other"));
    expect(current.messages.map((message) => message.content)).toEqual(["elsewhere"]);
    expect(current.hiddenErrorsCount).toBe(1);
    expect(current.hiddenErrorsUnread).toBe(true);
    await act(async () => current.selectSession("s"));
    expect(current.messages.map((message) => message.content)).toEqual(["first", "last"]);
    expect(current.hiddenErrorsUnread).toBe(false);
  });

  it("ignores replayed warnings and existing graph revisions after leaving research", async () => {
    await receive(1);
    act(() => current.setCurrentView("trace"));
    act(() => current.setCurrentView("chat"));
    await receive(1);
    expect(current.traceUnread).toBe(false);
    expect(current.hiddenErrorsUnread).toBe(false);
  });

  it("does not flag a visible warning when folding is off", async () => {
    act(() => current.setMessageFilterEnabled(HIDE_NON_FATAL_AGENT_ERRORS, false));
    await receive(1, 0);
    expect(current.traceUnread).toBe(true);
    expect(current.hiddenErrorsUnread).toBe(false);
  });

  it.each(["trace", "agents"] as const)("acknowledges both signals on entry through %s", async (entry) => {
    await receive(1);
    expect(current.traceUnread).toBe(true);
    expect(current.hiddenErrorsUnread).toBe(true);
    act(() => current.setCurrentView(entry));
    expect(current.traceUnread).toBe(false);
    expect(current.hiddenErrorsUnread).toBe(false);
    expect(current.hiddenErrorsCount).toBe(1);
  });

  it.each(["trace", "agents"] as const)("keeps live updates seen in %s, then signals fresh chat activity", async (entry) => {
    act(() => current.setCurrentView(entry));
    await receive(1);
    act(() => current.setCurrentView("chat"));
    expect(current.traceUnread).toBe(false);
    expect(current.hiddenErrorsUnread).toBe(false);
    await receive(2);
    expect(current.traceUnread).toBe(true);
    expect(current.hiddenErrorsUnread).toBe(true);
  });
});
