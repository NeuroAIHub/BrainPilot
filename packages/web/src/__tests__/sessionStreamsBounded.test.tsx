import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SSEProvider, useSSE } from "../contexts/SSEContext";

vi.mock("../config", () => ({ runtimeConfig: { useMockBackend: false } }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ isAuthReady: true }) }));
vi.mock("../contexts/SandboxContext", () => ({
  useSandbox: () => ({ currentSandbox: { id: "fixture", status: "running" } }),
}));
vi.mock("../utils/api", () => ({ getSSEUrl: (id: string) => "/events/" + id }));

// Keep callback references callable after close: a browser can have already
// queued a notification when a switch retires the old connection.
class Stream {
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  onopen?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor(readonly url: string) { sources.push(this); }
  open() { this.readyState = Stream.OPEN; this.onopen?.(); }
  close() { this.readyState = Stream.CLOSED; }
}
const sources: Stream[] = [];
const live = () => sources.filter(s => s.readyState !== Stream.CLOSED).map(s => s.url);
let current: ReturnType<typeof useSSE>;
let root: ReactTestRenderer;
function Probe() {
  current = useSSE();
  return null;
}
function visit(id: string) {
  act(() => current.connectSession(id));
  const source = sources[sources.length - 1];
  act(() => source.open());
  return source;
}
function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}
beforeEach(() => {
  vi.useFakeTimers();
  sources.length = 0;
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  act(() => { root = create(<SSEProvider><Probe /></SSEProvider>); });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("session streams on a shared HTTP/1.1 origin", () => {
  it("keeps one open connection across ten switches, including duplicate selections", () => {
    for (let i = 0; i < 10; i++) {
      const id = "s" + i;
      visit(id);
      act(() => current.connectSession(id));
      expect(live()).toEqual(["/events/" + id]);
      expect(current.connections.get(id)).toBe("open");
    }
    expect(sources).toHaveLength(10);
    act(() => current.disconnectSession("s9"));
    advance(40_000);
    expect(live()).toEqual([]);
  });

  it("ignores delayed open, error and message callbacks after A → B → A", () => {
    const stale = visit("a");
    visit("b");
    const fresh = visit("a");
    const notify = { data: JSON.stringify({ type: "RUN_STARTED", runId: "r", threadId: "a" }) };
    act(() => { stale.onopen?.(); stale.onmessage?.(notify); stale.onerror?.(); });
    advance(10_000);
    expect(current.connections.get("a")).toBe("open");
    expect(current.queueRef.current?.get("a") ?? []).toHaveLength(0);
    expect(sources).toHaveLength(3);
    act(() => fresh.onmessage?.(notify));
    expect(current.queueRef.current?.get("a")).toHaveLength(1);
  });

  it("reconnects the current stream once and cancels a pending retry on switch", () => {
    const a = visit("a");
    act(() => a.onerror?.());
    expect(live()).toEqual([]);
    advance(3_000);
    expect(live()).toEqual(["/events/a"]);
    const retry = sources[1];
    act(() => { retry.open(); retry.onerror?.(); });
    visit("b");
    advance(40_000);
    expect(live()).toEqual(["/events/b"]);
    expect(sources).toHaveLength(3);
  });

  it("never revives an abandoned connecting stream on watchdog or pageshow", () => {
    act(() => current.connectSession("slow"));
    advance(8_100);
    visit("b");
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    advance(40_000);
    expect(live()).toEqual(["/events/b"]);
    expect(sources).toHaveLength(2);
  });
});
