import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";
import { deliveryScripts } from "../tools/delivery-activation.js";
import { runPairedDelivery } from "../tools/delivery-runner.js";

vi.mock("../tools/delivery-runner.js", () => ({
  PairedDeliveryError: class extends Error {},
  runPairedDelivery: vi.fn(),
}));

const first = "本次对话附件：synthetic-theta.csv\n\n请把附件里这份合成数据中每只鼠的前后数据画成组会用的配对图，保留单次观测。请给我能重跑的脚本和一页简短中文 Markdown 报告，仅作描述，不做推断。";
const args = { csv: ".attachments/synthetic-theta.csv", id: "mouse", group: "group", time: "time", value: "theta",
  before: "baseline", after: "followup", lang: "zh", version: "results-v1", synthetic: true };
let root: string;
let manager: SessionManager;
let agent: Parameters<typeof mockAgentFactory>[0];
let release: () => void;

beforeEach(async () => {
  vi.resetAllMocks();
  root = await mkdtemp(join(tmpdir(), "bp-recovery-"));
  const gate = Promise.withResolvers<void>();
  release = gate.resolve;
  manager = new SessionManager({ dataRoot: root, persist: false, systemPluginEnv: {}, agentFactory: async options => {
    const session = await mockAgentFactory(options);
    session.prompt = async () => { agent = options; await gate.promise; };
    session.abort = async () => release();
    return session;
  } });
});

afterEach(async () => {
  release();
  await manager.shutdownAndSave();
  await rm(root, { recursive: true, force: true });
});

async function setup(question = first) {
  const { id } = await manager.createSession({ domainResources: "full" });
  const cwd = join(root, "workspaces", id);
  await mkdir(join(cwd, ".attachments"), { recursive: true });
  await writeFile(join(cwd, args.csv), "mouse,group,time,theta\nB02,treated,followup,8.5\n");
  expect((await manager.sendMessage(id, question)).accepted).toBe(true);
  await vi.waitFor(() => expect(agent?.sessionId).toBe(id));
  await agent.renderMethodReference?.(question, false);
  const tool = (name: string) => agent.systemTools.find(t => t.name === name)!;
  const save = tool("save_delivery_scripts");
  const run = tool("run_delivery");
  async function browse() {
    for (const file of deliveryScripts) {
      expect((await tool("skill_search").execute({ mode: "browse", relative_path: file.relativePath })).isError).toBeFalsy();
    }
  }
  return { run, save, browse, cwd };
}

it("preserves the strict Pi rejection hooks through the default session wrapper without repairing model input", async () => {
  const { run, save, cwd } = await setup();
  const before = await readdir(cwd);
  expect(run.parameters.additionalProperties).toBe(false);
  expect(Object.keys(run.parameters.properties as object).sort()).toEqual(
    ["after","before","csv","group","id","lang","synthetic","time","unit","value","version"]);
  const empty = {};
  expect(save.prepareArguments!(empty)).toBe(empty);
  expect(() => save.prepareArguments!({ extraField: cwd })).toThrow(/^No files saved by this call\..*shell fallback\.$/);
  expect(run.prepareArguments!(args)).toBe(args);
  for (const value of [null, [], {}, { ...args, extraField: cwd }, { ...args, csv: null },
    { ...args, lang: "zz" }, { ...args, version: "../other" }, { ...args, unit: 1 },
    { ...args, synthetic: "true" }, { ...args, time: ["time"] }]) {
    const original = structuredClone(value);
    expect(() => run.prepareArguments!(value)).toThrow(/invalid_request/);
    try { run.prepareArguments!(value); } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain("This call did not run");
      expect(message).toContain("No other fields");
      expect(message).not.toContain(cwd);
      expect(message).not.toMatch(/extraField|synthetic-theta|Received arguments|results-v1/);
    }
    expect(value).toEqual(original);
  }
  expect(await readdir(cwd)).toEqual(before);
  expect(runPairedDelivery).not.toHaveBeenCalled();
});

it("returns scoped input facts only after saving, and leaves the first attempt available after rejected requests", async () => {
  const { run, save, browse, cwd } = await setup();
  const denied = await save.execute({});
  expect(denied.isError).toBe(true);
  expect(denied.content[0]!.text).not.toContain(args.csv);
  await browse();
  const saved = JSON.parse((await save.execute({})).content[0]!.text);
  expect(saved.usage).toContain(args.csv);
  expect(saved.usage).toContain("synthetic true");
  expect(saved.usage).not.toMatch(/results-v1|baseline|followup/);
  const before = await readdir(cwd);
  for (const bad of [{ csv: "other.csv" }, { after: args.before }, { group: args.value },
    { unit: "invented" }, { synthetic: false }, { extraKey: cwd }]) {
    const result = await run.execute({ ...args, ...bad });
    expect(result.isError).toBe(true);
    const text = result.content[0]!.text;
    expect(JSON.parse(text).stage).toBe("invalid_request");
    expect(text).not.toMatch(/invented|other\.csv|extraKey/);
    expect(text).not.toContain(cwd);
  }
  expect(await readdir(cwd)).toEqual(before);
  expect(runPairedDelivery).not.toHaveBeenCalled();
  // A failure after the runner starts is not a parameter error and cannot be retried.
  vi.mocked(runPairedDelivery).mockRejectedValueOnce(Error("unknown outcome"));
  for (let i = 0; i < 2; i++) {
    const result = JSON.parse((await run.execute(args)).content[0]!.text);
    expect(result).toEqual({ status: "failed", stage: "execution_failed", exitCode: null });
  }
  expect(runPairedDelivery).toHaveBeenCalledTimes(1);
});

it("does not grant access or disclose attachment facts for ordinary turns", async () => {
  const { save, run } = await setup("请只解释什么是配对数据。");
  expect((await save.execute({})).isError).toBe(true);
  expect(JSON.parse((await run.execute(args)).content[0]!.text).stage).toBe("permission_denied");
  expect(runPairedDelivery).not.toHaveBeenCalled();
});
