import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftStore } from "../contexts/draftStore";
import { useAtlasReview } from "../components/shell/public-atlas/useAtlasReview";
import { bindMeasurements } from "../components/chat/measurements";
import { path } from "../components/shell/labAccess";

const active = vi.hoisted(() => ({ owner: "owner-A", sandbox: "workspace-A" }));
vi.mock("../contexts/SandboxContext", () => ({
  useSandbox: () => ({ currentSandbox: { id: active.sandbox } }),
}));
vi.mock("../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: active.owner }, isAuthReady: true }),
}));
vi.mock("../contexts/SessionContext", () => ({
  useSessions: () => ({ isDraft: true, currentView: "chat", isConnected: true }),
}));
vi.mock("../config", () => ({ runtimeConfig: { localMode: false } }));

const scope = "__draft__";
const card = { text: "NeuroVault 50291\nT ≈ -20.271724", title: "计算示例", detail: "分区 12" };
const origin = "https://workspace.invalid";

describe("public map confirmation and access recheck", () => {
  let review: ReturnType<typeof useAtlasReview>;
  let renderer: ReactTestRenderer;
  let respond: (allowed: boolean) => void;
  let close = vi.fn();
  let denied = vi.fn();
  function Portal() {
    review = useAtlasReview({ zh: true, close, denied });
    return null;
  }
  beforeEach(() => {
    active.owner = "owner-A";
    active.sandbox = "workspace-A";
    close = vi.fn();
    denied = vi.fn();
    vi.stubGlobal("document", { body: { isConnected: true }, hidden: false, getElementById: () => ({ value: "原问题" }) });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("location", { origin });
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    vi.stubGlobal("fetch", vi.fn((url: string, options: RequestInit) => {
      expect(url).toBe(path + "access.json");
      expect(options.method).toBe("GET");
      expect(options.body).toBeUndefined();
      return new Promise(resolve => {
        respond = lab => resolve({
          status: 200, redirected: false, url: origin + url,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => JSON.stringify({ local: true, lab, events: true }),
        });
      });
    }));
    bindMeasurements(scope, active.sandbox);
    draftStore.set(scope, "原问题");
    act(() => { renderer = create(<Portal/>); });
  });
  afterEach(() => {
    act(() => renderer.unmount());
    draftStore.delete(scope);
    bindMeasurements(null);
    vi.unstubAllGlobals();
  });

  it("waits for an explicit commit, fetches only access, and inserts the reviewed text once", async () => {
    const ticket = review(card)!;
    expect(fetch).not.toHaveBeenCalled();
    const inFlight = ticket.apply(new AbortController().signal);
    expect(draftStore.get(scope)).toBe("原问题");
    await expect(ticket.apply(new AbortController().signal)).resolves.toBe(false);
    respond(true);
    await expect(inFlight).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(draftStore.get(scope)).toBe("原问题\n\n" + card.text);
    expect(draftStore.getCitations(scope)).toEqual([card]);
    expect(close).toHaveBeenCalledOnce();
  });

  it("expires the old preview across an owner round trip even before confirmation", async () => {
    const ticket = review(card)!;
    for (const owner of ["owner-B", "owner-A"]) {
      active.owner = owner;
      act(() => renderer.update(<Portal/>));
    }
    const result = ticket.apply(new AbortController().signal);
    expect(fetch).not.toHaveBeenCalled();
    await expect(result).resolves.toBe(false);
    expect(draftStore.get(scope)).toBe("原问题");
    expect(draftStore.getCitations(scope)).toHaveLength(0);
  });

  it.each(["denied", "dismissed", "hidden", "updated draft", "different workspace", "different owner"])(
    "never consumes an outdated approval when %s", async cause => {
      const ctrl = new AbortController();
      const inFlight = review(card)!.apply(ctrl.signal);
      if (cause === "dismissed") ctrl.abort();
      if (cause === "hidden") Object.assign(document, { hidden: true });
      if (cause === "updated draft") draftStore.set(scope, "changed");
      if (cause === "different workspace") active.sandbox = "workspace-B";
      if (cause === "different owner") active.owner = "owner-B";
      act(() => {
        bindMeasurements(scope, active.sandbox);
        renderer.update(<Portal/>);
      });
      respond(cause !== "denied");
      expect(await inFlight).toBe(false);
      expect(draftStore.get(scope)).toBe(cause === "updated draft" ? "changed" : "原问题");
      expect(draftStore.getCitations(scope)).toEqual([]);
      expect(close).not.toHaveBeenCalled();
      if (cause === "denied") expect(denied).toHaveBeenCalledOnce();
    },
  );
});
