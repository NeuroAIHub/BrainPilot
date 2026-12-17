import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SandboxProvider, useSandbox } from "../contexts/SandboxContext";

const sandbox = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  rebuild: vi.fn(),
  destroy: vi.fn(),
  stats: vi.fn(async () => ({})),
  logs: vi.fn(async () => ""),
}));
vi.mock("../config", () => ({ runtimeConfig: { localMode: false } }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ isAuthReady: true }) }));
vi.mock("../utils/api", () => ({ api: { sandbox } }));

const box = (status: string) => ({ id: "fixture", name: "default", status });
let current: ReturnType<typeof useSandbox>;
let root: ReactTestRenderer | undefined;

function Probe() {
  current = useSandbox();
  return null;
}

async function mount() {
  await act(async () => { root = create(<SandboxProvider><Probe /></SandboxProvider>); });
}

async function advance(milliseconds: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.clearAllMocks();
  sandbox.list.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("remote sandbox readiness", () => {
  it.each(["creating", "rebuilding"])("rechecks a server still %s after the request completes", async (status) => {
    let running = false;
    sandbox.list.mockImplementation(async () => [box(running ? "running" : status)]);
    await mount();
    expect(current.status).toBe(status);
    running = true;
    await advance(10_000);
    expect(current.status).toBe("running");
    const count = sandbox.list.mock.calls.length;
    await advance(15_000);
    expect(sandbox.list).toHaveBeenCalledTimes(count);
    expect(sandbox.create).not.toHaveBeenCalled();
    expect(sandbox.rebuild).not.toHaveBeenCalled();
  });

  it("starts an empty workspace once and follows the returned transitional state", async () => {
    sandbox.list.mockResolvedValueOnce([]).mockResolvedValue([box("running")]);
    sandbox.create.mockResolvedValueOnce(box("creating"));
    await mount();
    await advance(10_000);
    expect(current.status).toBe("running");
    expect(sandbox.create).toHaveBeenCalledTimes(1);
    expect(sandbox.rebuild).not.toHaveBeenCalled();
  });

  it("keeps waiting for the same environment across empty and unrelated lists", async () => {
    sandbox.list.mockResolvedValueOnce([box("creating")])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...box("running"), id: "other" }])
      .mockResolvedValue([box("running")]);
    await mount();
    await advance(15_000);
    expect(current.currentSandbox).toMatchObject({ id: "fixture", status: "running" });
    expect(sandbox.create).not.toHaveBeenCalled();
    expect(sandbox.rebuild).not.toHaveBeenCalled();
  });

  it("does not overlap pending polls and stops on unmount", async () => {
    let finish!: (boxes: ReturnType<typeof box>[]) => void;
    const pending = new Promise<ReturnType<typeof box>[]>((resolve) => { finish = resolve; });
    sandbox.list.mockResolvedValueOnce([box("creating")]).mockReturnValue(pending);
    await mount();
    await advance(15_000);
    expect(sandbox.list).toHaveBeenCalledTimes(2);
    act(() => root!.unmount());
    root = undefined;
    finish([box("creating")]);
    await advance(20_000);
    expect(sandbox.list).toHaveBeenCalledTimes(2);
  });

  it("survives a transient error without creating another environment", async () => {
    sandbox.list.mockResolvedValueOnce([box("creating")])
      .mockRejectedValueOnce(new Error("temporary interruption"))
      .mockResolvedValue([box("running")]);
    await mount();
    await advance(15_000);
    expect(current.status).toBe("running");
    expect(sandbox.create).not.toHaveBeenCalled();
  });

  it("ignores a late poll after a manual refresh has found the running environment", async () => {
    let finish!: (boxes: ReturnType<typeof box>[]) => void;
    const pending = new Promise<ReturnType<typeof box>[]>((resolve) => { finish = resolve; });
    sandbox.list.mockResolvedValueOnce([box("rebuilding")])
      .mockReturnValueOnce(pending)
      .mockResolvedValue([box("running")]);
    await mount();
    await advance(5_000);
    expect(sandbox.list).toHaveBeenCalledTimes(2);
    await act(async () => { await current.refresh(); });
    expect(current.status).toBe("running");
    await act(async () => { finish([box("rebuilding")]); });
    expect(current.status).toBe("running");
  });

  it("bounds transition polling while keeping manual refresh usable", async () => {
    sandbox.list.mockResolvedValue([box("creating")]);
    await mount();
    await advance(120_000);
    const count = sandbox.list.mock.calls.length;
    expect(count).toBeGreaterThan(1);
    expect(current.error).toBeTruthy();
    await advance(60_000);
    expect(sandbox.list).toHaveBeenCalledTimes(count);
    expect(sandbox.create).not.toHaveBeenCalled();
    sandbox.list.mockResolvedValueOnce([box("running")]);
    await act(async () => { await current.refresh(); });
    expect(current.status).toBe("running");
  });

  it("does not keep querying a stable running environment", async () => {
    sandbox.list.mockResolvedValue([box("running")]);
    await mount();
    await advance(30_000);
    expect(sandbox.list).toHaveBeenCalledTimes(1);
    expect(sandbox.create).not.toHaveBeenCalled();
  });
});
