import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";
import { deliveryScripts } from "../tools/delivery-activation.js";
import { runPairedDelivery, type PairedDeliveryJob } from "../tools/delivery-runner.js";

vi.mock("../tools/delivery-runner.js", () => ({
  PairedDeliveryError: class extends Error {},
  runPairedDelivery: vi.fn(),
}));

const first = "本次对话附件：synthetic-theta.csv\n\n请把附件里这份合成数据中每只鼠的前后数据画成组会用的配对图，保留单次观测。请给我能重跑的脚本和一页简短中文 Markdown 报告，仅作描述，不做推断。";
const second = "更正一下，B02 的 followup 应该是 10.5。请保留原始表和上一版成果，另存修正后的版本，重新出图并更新脚本和中文结果。";
const params = { csv: ".attachments/synthetic-theta.csv", id: "mouse", group: "group", time: "time", value: "theta",
  before: "baseline", after: "followup", lang: "zh", version: "results-v1" };
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
let root: string;
let manager: SessionManager;
const agents = new Map<string, Parameters<typeof mockAgentFactory>[0]>();
const locks = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();

beforeEach(async () => {
  vi.resetAllMocks();
  root = await mkdtemp(join(tmpdir(), "bp-run-"));
  manager = new SessionManager({ dataRoot: root, persist: false, systemPluginEnv: {}, agentFactory: async args => {
    const agent = await mockAgentFactory(args);
    agents.set(args.sessionId + args.agentName, args);
    agent.prompt = async () => {
      const pause = Promise.withResolvers<void>();
      locks.set(args.sessionId + args.agentName, pause);
      await pause.promise;
    };
    agent.abort = async () => { locks.get(args.sessionId + args.agentName)?.resolve(); };
    return agent;
  } });
});

afterEach(async () => {
  for (const lock of locks.values()) lock.resolve();
  await manager.shutdownAndSave();
  await rm(root, { recursive: true, force: true });
  agents.clear();
  locks.clear();
});

async function begin(input = first, reuse?: string) {
  const id = reuse ?? (await manager.createSession({ domainResources: "full" })).id;
  const cwd = join(root, "workspaces", id);
  if (!reuse) {
    await mkdir(join(cwd, ".attachments"), { recursive: true });
    await writeFile(join(cwd, params.csv), "mouse,group,time,theta\nB02,treated,followup,8.5\n");
  }
  expect((await manager.sendMessage(id, input)).accepted).toBe(true);
  await vi.waitFor(() => expect(locks.has(id + "principal")).toBe(true));
  const p = agents.get(id + "principal")!;
  const invoke = (name: string, args: Record<string, unknown> = {}) => p.systemTools.find(t => t.name === name)!.execute(args);
  const hint = await p.renderMethodReference?.(input, false);
  const run = (patch: Record<string, unknown> = {}) => invoke("run_delivery", { ...params, ...patch });
  const read = async () => {
    for (const file of deliveryScripts) {
      const result = await invoke("skill_search", { mode: "browse", relative_path: file.relativePath });
      expect(result.isError).not.toBe(true);
    }
  };
  const finish = async () => {
    locks.get(id + "principal")!.resolve();
    locks.delete(id + "principal");
    await vi.waitFor(() => expect(manager.getSessionState(id)?.runState.active).toBe(false));
  };
  return { id, cwd, p, hint, run, read, invoke, finish };
}

// No interpreter in the unit test. Real script execution is covered separately.
async function fixture(job: PairedDeliveryJob) {
  expect(await job.authorized()).toBe(true);
  await mkdir(join(job.workspace, job.version));
  const files = [];
  for (const name of ["figure.png", "figure.csv", "report.md", "deliver.py", "plot_individuals.py"]) {
    const path = job.version + "/" + name;
    const data = Buffer.from("synthetic receipt " + name);
    await writeFile(join(job.workspace, path), data, { flag: "wx" });
    files.push({ path, bytes: data.length, sha256: digest(data) });
  }
  return { exitCode: 0, files, inputSha256: digest(await readFile(join(job.workspace, job.csv))) };
}

it("requires separate reads, save and execute; coalesces duplicates and checks the actual outputs", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin();
  expect(t.hint).toContain("run_delivery");
  expect((await t.run()).isError).toBe(true);
  await t.read();
  expect((await t.run()).isError).toBe(true);
  expect((await t.invoke("save_delivery_scripts")).content[0]!.text).toContain("run_delivery");
  expect(runPairedDelivery).not.toHaveBeenCalled();
  for (const patch of [{ command: "ignored" }, { script: "evil.py" }, { csv: "other.csv" }, { csv: "../x.csv" },
    { version: "../v1" }, { unit: "invented" }, { synthetic: false }, { value: "--help" }]) {
    expect((await t.run(patch)).isError).toBe(true);
  }
  const replies = await Promise.all([t.run(), t.run()]);
  expect(replies.map(r => JSON.parse(r.content[0]!.text).status).sort()).toEqual(["already_completed", "completed"]);
  expect(JSON.stringify(replies)).not.toContain(root);
  expect(runPairedDelivery).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ synthetic: true }));
  expect((await t.run({ version: "changed" })).isError).toBe(true);
  await appendFile(join(t.cwd, "results-v1/report.md"), "changed");
  expect((await t.run()).isError).toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(1);
});

it("restricts the next correction to a new CSV, fresh reads and newly saved scripts", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const a = await begin();
  await a.read();
  await a.invoke("save_delivery_scripts");
  expect((await a.run()).isError).not.toBe(true);
  await writeFile(join(a.cwd, "existing.csv"), "another file");
  await a.finish();
  const b = await begin(second, a.id);
  expect(b.hint).toContain("重新检索");
  const update = { version: "results-v2", csv: "revised.csv" };
  await writeFile(join(b.cwd, update.csv), (await readFile(join(b.cwd, params.csv), "utf8")).replace("8.5", "10.5"));
  expect((await b.run(update)).isError).toBe(true);
  expect((await b.invoke("save_delivery_scripts")).isError).toBe(true);
  await b.read();
  await b.invoke("save_delivery_scripts");
  expect((await b.run({ ...update, csv: "existing.csv" })).isError).toBe(true);
  expect((await b.run(update)).isError).not.toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(2);
  const calls = vi.mocked(runPairedDelivery).mock.calls;
  expect(calls[0]![0].scriptsDirectory).not.toBe(calls[1]![0].scriptsDirectory);
  await b.finish();
  const c = await begin("再说一遍", b.id);
  expect((await c.run(update)).isError).toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(2);
});

it("does not grant on an isolated correction, ambiguous CSV, read-only request or another session", async () => {
  const a = await begin();
  await a.read();
  await a.invoke("save_delivery_scripts");
  for (const input of [second, first.replace("theta.csv", "theta.csv, other.csv"), first + " 不要运行。", "你好"]) {
    const b = await begin(input);
    expect((await b.run()).isError).toBe(true);
  }
  expect(runPairedDelivery).not.toHaveBeenCalled();
});

it("denies base mode, excluded skills and other roles", async () => {
  for (const config of [{ domainResources: "base" as const }, { resources: { builtinToolIds: [] } },
    { resources: { skillIds: ["02_Cross-Domain_Foundation/research-delivery"] } }]) {
    const s = await manager.createSession(config);
    await manager.ensureAgent(s.id, "principal");
    expect(agents.get(s.id + "principal")!.allowedToolNames).not.toContain("run_delivery");
  }
  const a = await begin();
  for (const name of ["engineer", "auditor", "trace"]) {
    await manager.ensureAgent(a.id, name);
    expect(agents.get(a.id + name)!.allowedToolNames).not.toContain("run_delivery");
  }
});

it("rechecks write, bash, read, script integrity and the global switch", async () => {
  const a = await begin();
  await a.read();
  const result = await a.invoke("save_delivery_scripts");
  const directory = JSON.parse(result.content[0]!.text).directory;
  for (const tool of ["write", "bash", "read", "skill_search"]) {
    const names = a.p.allowedToolNames;
    names.splice(names.indexOf(tool), 1);
    expect((await a.run()).isError).toBe(true);
    names.push(tool);
  }
  const file = join(a.cwd, directory, "deliver.py");
  const bytes = await readFile(file);
  await appendFile(file, "altered");
  expect((await a.run()).isError).toBe(true);
  await writeFile(file, bytes);
  await writeFile(join(root, "bp_template/tool_toggles.json"), '{"skill_search":false}');
  expect((await a.run()).isError).toBe(true);
  expect(runPairedDelivery).not.toHaveBeenCalled();
});

it("cancels the running job when the user stops the turn", async () => {
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  const started = Promise.withResolvers<void>();
  vi.mocked(runPairedDelivery).mockImplementationOnce(async job => {
    started.resolve();
    await new Promise(resolve => job.signal.addEventListener("abort", resolve, { once: true }));
    throw Error("not exposed");
  });
  const pending = t.run();
  await started.promise;
  await manager.interrupt(t.id);
  const result = await pending;
  expect(result.isError).toBe(true);
  expect(result.content[0]!.text).toContain("cancelled");
  expect(result.content[0]!.text).not.toContain("not exposed");
});

it("does not invent a physical unit from a design unit or a missing unit", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin(first + "以小鼠为单位。未提供单位。");
  await t.read();
  await t.invoke("save_delivery_scripts");
  expect((await t.run({ unit: "Hz" })).isError).toBe(true);
  expect((await t.run()).isError).not.toBe(true);
  expect(vi.mocked(runPairedDelivery).mock.calls[0]![0].unit).toBeUndefined();
});

it("passes an explicitly requested unit only when it matches", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin(first + "单位为µV。");
  await t.read();
  await t.invoke("save_delivery_scripts");
  expect((await t.run({ unit: "mV" })).isError).toBe(true);
  expect((await t.run({ unit: "µV" })).isError).not.toBe(true);
  expect(vi.mocked(runPairedDelivery).mock.calls[0]![0].unit).toBe("µV");
});

it("never treats exit zero without artifacts as a completed delivery", async () => {
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  vi.mocked(runPairedDelivery).mockResolvedValue({ exitCode: 0, inputSha256: "", files: [] });
  const failed = await t.run();
  expect(failed.isError).toBe(true);
  expect(JSON.parse(failed.content[0]!.text)).toEqual({ status: "failed", stage: "verification_failed", exitCode: 0 });
  await t.finish();
  const next = await begin(second, t.id);
  expect(next.hint).toBeUndefined();
  expect((await next.run({ csv: "revised.csv" })).isError).toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(1);
});

it("does not rerun while the principal is reviewing the result", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  expect((await t.run()).isError).not.toBe(true);
  const dispatch = await t.invoke("dispatch_task", {
    to: "auditor", content: "check the exact draft", review_text: "synthetic draft", review_scopes: ["data", "methods"],
  });
  expect(dispatch.isError).not.toBe(true);
  expect((await t.run()).isError).toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(1);
});

it("does not trust a previous report that has changed on disk", async () => {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  expect((await t.run()).isError).not.toBe(true);
  await t.finish();
  const correction = await begin(second, t.id);
  await correction.read();
  await correction.invoke("save_delivery_scripts");
  await writeFile(join(t.cwd, "revised.csv"), "new");
  await appendFile(join(t.cwd, "results-v1/report.md"), "edited");
  expect((await correction.run({ csv: "revised.csv", version: "new" })).isError).toBe(true);
  expect(runPairedDelivery).toHaveBeenCalledTimes(1);
});
