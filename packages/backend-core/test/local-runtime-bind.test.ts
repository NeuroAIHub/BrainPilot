import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_RUNTIME_LOOPBACK_ENV,
  LocalProcessOrchestrator,
  type SpawnedProcess,
} from "../src/local-orchestrator.js";
import { DockerOrchestrator } from "../src/docker-orchestrator.js";
import { startServer } from "../../runtime/src/server.js";

const serveMock = vi.hoisted(() => vi.fn());
vi.mock("@hono/node-server", () => ({ serve: serveMock }));

const ENV_KEYS = [
  "BP_HOST",
  "BP_MODE",
  "BP_LOCAL_RUNTIME_LOOPBACK",
  "PI_CODING_AGENT_DIR",
  "BP_KB_ROOT",
] as const;

let savedEnv: Record<string, string | undefined> = {};
let tempRoots: string[] = [];

function makeFakeProc(): SpawnedProcess {
  const exitListeners: Array<(code: number | null, signal: NodeJS.Signals | null) => void> = [];
  const proc: SpawnedProcess & { emitExit: (code: number | null, signal: NodeJS.Signals | null) => void } = {
    pid: 4242,
    on(event: string, listener: (...args: never[]) => void) {
      if (event === "exit") exitListeners.push(listener as never);
      return proc;
    },
    kill() {
      queueMicrotask(() => proc.emitExit(null, "SIGTERM"));
      return true;
    },
    emitExit(code, signal) {
      for (const listener of exitListeners) listener(code, signal);
    },
  };
  return proc;
}

function makeStubManager() {
  return {
    ensurePersistentLayout: async () => {},
    restoreFromDisk: async () => [],
    ensureSkillsMaterialized: async () => {},
    ensureKbMaterialized: async () => {},
    shutdownAndSave: async () => {},
    metrics: () => ({}),
  };
}

function armFakeServe(): void {
  serveMock.mockReset();
  serveMock.mockImplementation(
    (
      options: { port?: number },
      onListen?: (info: { port: number; address: string; family: string }) => void,
    ) => {
      const server = {
        close: (cb?: () => void) => {
          cb?.();
          return server;
        },
      };
      queueMicrotask(() => {
        onListen?.({
          port: options.port === 0 ? 43210 : (options.port ?? 43210),
          address: "127.0.0.1",
          family: "IPv4",
        });
      });
      return server;
    },
  );
}

async function bootRuntimeWithStubManager(): Promise<Awaited<ReturnType<typeof startServer>>> {
  const root = mkdtempSync(join(tmpdir(), "bp-local-bind-"));
  tempRoots.push(root);
  process.env.PI_CODING_AGENT_DIR = join(root, "pi-agent");
  process.env.BP_KB_ROOT = join(root, "KnowledgeBase");
  return startServer({
    port: 0,
    dataRoot: root,
    persist: false,
    manager: makeStubManager() as never,
  });
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  armFakeServe();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true });
  tempRoots = [];
});

describe("local runtime loopback bind", () => {
  it("pins the local child env to loopback even when the outer env exports BP_HOST=0.0.0.0", async () => {
    process.env.BP_HOST = "0.0.0.0";
    process.env[LOCAL_RUNTIME_LOOPBACK_ENV] = "0";

    const proc = makeFakeProc();
    const spawnFn = vi.fn(() => proc);
    const orch = new LocalProcessOrchestrator({
      execPath: "/usr/bin/node",
      runtimeServerPath: "/abs/runtime/server.js",
      dataDir: "/tmp/bp-local",
      port: 9501,
      spawnFn,
      healthProbe: async () => true,
      sleep: async () => {},
    });

    await orch.ensureRuntime();
    expect(spawnFn).toHaveBeenCalledTimes(1);
    const [cmd, args, opts] = spawnFn.mock.calls[0]!;
    expect(cmd).toBe("/usr/bin/node");
    expect(args).toEqual(["/abs/runtime/server.js"]);
    const env = opts.env as NodeJS.ProcessEnv;
    expect(env[LOCAL_RUNTIME_LOOPBACK_ENV]).toBe("1");
    expect(env.BP_HOST).toBe("127.0.0.1");
    expect(env.PORT).toBe("9501");
    expect(env.AGENT_RUNTIME_PORT).toBe("9501");
    expect(env.BP_DATA_DIR).toBe("/tmp/bp-local");
    // The parent process env is not mutated.
    expect(process.env.BP_HOST).toBe("0.0.0.0");

    await orch.stopRuntime();
  });

  it("explicitly binds the runtime to 127.0.0.1 when the local-child marker is set", async () => {
    process.env.BP_HOST = "0.0.0.0";
    process.env[LOCAL_RUNTIME_LOOPBACK_ENV] = "1";

    const handle = await bootRuntimeWithStubManager();
    try {
      const serveOpts = serveMock.mock.calls[0]![0] as Record<string, unknown>;
      expect(serveOpts.hostname).toBe("127.0.0.1");
      expect(serveOpts.port).toBe(0);
      expect(handle.port).toBe(43210);
    } finally {
      await handle.close();
    }
  });

  it("leaves standalone/container runtime launches on the default bind even with BP_HOST/BP_MODE set", async () => {
    delete process.env[LOCAL_RUNTIME_LOOPBACK_ENV];
    process.env.BP_HOST = "0.0.0.0";
    process.env.BP_MODE = "docker";

    const handle = await bootRuntimeWithStubManager();
    try {
      const serveOpts = serveMock.mock.calls[0]![0] as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(serveOpts, "hostname")).toBe(false);
      expect(serveOpts.port).toBe(0);
    } finally {
      await handle.close();
    }
  });

  it("does not inject the local loopback marker into Docker runtime containers", async () => {
    const container = {
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    };
    const docker = { createContainer: vi.fn(async () => container) } as never;
    const orch = new DockerOrchestrator({
      docker,
      image: "brainpilot-sandbox:test",
      containerPort: 8081,
      hostPort: 18081,
      dataDir: "/host/bp",
      healthProbe: async () => true,
      sleep: async () => {},
    });

    await orch.ensureRuntime();
    const createArg = (docker as { createContainer: ReturnType<typeof vi.fn> })
      .createContainer.mock.calls[0]![0] as { Env: string[]; HostConfig?: Record<string, unknown> };
    expect(createArg.Env.some((entry) => entry.startsWith(`${LOCAL_RUNTIME_LOOPBACK_ENV}=`))).toBe(false);
    expect(createArg.Env).toContain("PORT=8081");
    expect(createArg.Env).toContain("AGENT_RUNTIME_PORT=8081");
    expect(createArg.HostConfig?.PortBindings).toEqual({
      "8081/tcp": [{ HostPort: "18081" }],
    });
    expect(container.start).toHaveBeenCalledTimes(1);

    await orch.stopRuntime();
  });
});
