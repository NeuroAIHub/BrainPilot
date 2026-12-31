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
  manager = makeManager();
});
function makeManager(systemPluginEnv = {}) {
  return new SessionManager({ dataRoot: root, persist: false, systemPluginEnv, agentFactory: async args => {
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
}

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
  await p.renderMethodReference?.(input, false);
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
  return { id, cwd, p, run, read, invoke, finish };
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


const paths = ["figure.csv", "report.md", "deliver.py", "plot_individuals.py"].map(f => "results-v1/" + f);

type Client = Awaited<ReturnType<typeof begin>>;
function short(reply: string) {
  return JSON.parse(reply).versionReviewRequest as Record<string, string>;
}
function schema(p: Client["p"]) {
  return p.systemTools.find(tool => tool.name === "dispatch_task")?.parameters.properties as Record<string, unknown> | undefined;
}
const reviewers = () => [...agents.values()].filter(a => a.agentName.startsWith("bp-review-"));
const wait = () => vi.waitFor(() => expect(reviewers().filter(a => locks.has(a.sessionId + a.agentName))).toHaveLength(2));

async function setup() {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  const response = await t.run();
  expect(response.isError).not.toBe(true);
  const reply = response.content[0]!.text;
  const dispatch = (args: Record<string, unknown>) => t.invoke("dispatch_task", args);
  return { ...t, request: short(reply), legacy: JSON.parse(reply).reviewRequest, dispatch };
}

it("offers the optional argument only to a Principal with execution and Auditor access", async () => {
  const t = await setup();
  expect(schema(t.p)?.review_delivery_version).toMatchObject({ type: "string" });
  for (const name of ["engineer", "auditor", "writer"]) {
    await manager.ensureAgent(t.id, name);
    const other = agents.get(t.id + name)!;
    expect(schema(other)?.review_delivery_version).toBeUndefined();
    const tool = other.systemTools.find(a => a.name === "dispatch_task");
    if (tool) expect((await tool.execute(t.request)).isError).toBe(true);
  }
  for (const config of [{ domainResources: "base" as const }, { resources: { builtinToolIds: [] } },
    { resources: { skillIds: ["02_Cross-Domain_Foundation/research-delivery"] } }]) {
    const { id } = await manager.createSession(config);
    await manager.ensureAgent(id, "principal");
    const other = agents.get(id + "principal")!;
    expect(schema(other)?.review_delivery_version).toBeUndefined();
    expect((await other.systemTools.find(a => a.name === "dispatch_task")!.execute(t.request)).isError).toBe(true);
  }
  await t.finish();
  await manager.shutdownAndSave();
  manager = makeManager({ BP_EXPERIMENT_DISABLE_PLUGINS: "org.brainpilot.auditor" });
  const disabled = await begin();
  expect(schema(disabled.p)?.review_delivery_version).toBeUndefined();
  expect((await disabled.invoke("dispatch_task", t.request)).isError).toBe(true);
  expect(reviewers()).toHaveLength(0);
});

it("binds one current receipt only and still requires independent complete reads from both reviewers", async () => {
  const t = await setup();
  expect(reviewers()).toHaveLength(0);
  expect(Object.keys(t.request).sort()).toEqual(["content", "review_delivery_version", "to"]);
  expect(short((await t.run()).content[0]!.text)).toEqual(t.request);
  const results = await Promise.all([t.dispatch(t.request), t.dispatch(t.legacy)]);
  expect(results.filter(r => !r.isError)).toHaveLength(1);
  await wait();
  for (const a of reviewers()) {
    const scope = a.systemPrompt.includes('"scope":"data"') ? "data" : "methods";
    const read = a.systemTools.find(tool => tool.name === "read_review_file")!;
    for (const path of [params.csv, params.version + "/figure.png", "other/report.md"]) {
      expect((await read.execute({ path })).isError).toBe(true);
    }
    for (const path of paths.slice(0, scope === "methods" ? 3 : 4)) {
      expect((await read.execute({ path })).content[0]!.text).toBe(await readFile(join(t.cwd, path), "utf8"));
    }
    const version = a.systemPrompt.match(/"version":"([a-f0-9]+)"/)![1];
    const reply = JSON.stringify({ scope, version, verdict: "PASS", evidence: ["reviewed"], unchecked: [] });
    await a.systemTools.find(tool => tool.name === "complete_task")!.execute({
      task_id: a.systemPrompt.match(/task_\d+/)![0], reply,
    });
    locks.get(a.sessionId + a.agentName)!.resolve();
  }
  const status = manager.getSessionState(t.id)?.researchProgress?.review;
  expect(status?.target).toBe("file");
  expect(t.p.renderTaskContext?.()).not.toContain("versionReviewRequest");
  expect(status?.scopes.map(s => s.state)).toEqual(["pass", "blocked"]);
  expect((await t.dispatch(t.request)).isError).toBe(true);
  expect((await t.dispatch(t.legacy)).isError).toBe(true);
});

it("rejects extra files, mixed selectors, scope changes, wrong versions and expired authorizations", async () => {
  const t = await setup();
  const tool = t.p.systemTools.find(t => t.name === "dispatch_task")!;
  for (const patch of [{ to: "engineer" }, { content: " " }, { content: "../x.csv" }, { review_text: "text" },
    { review_task_id: "task_000001" }, { review_scopes: ["sources"] }, { review_scopes: ["data"] },
    { review_scopes: ["data","data"] }, { files: ["report.md"] }, { review_delivery_version: ["v"] }]) {
    const bad = { ...t.request, ...patch };
    expect(() => tool.prepareArguments!(bad)).toThrow();
    expect((await t.dispatch(bad)).isError).toBe(true);
  }
  expect((await t.dispatch({ ...t.request, review_delivery_version: params.version })).isError).toBe(true);
  const names = t.p.allowedToolNames;
  names.splice(names.indexOf("read"), 1);
  expect((await t.dispatch(t.request)).isError).toBe(true);
  names.push("read");
  await writeFile(join(root, "bp_template", "tool_toggles.json"), '{"skill_search":false}');
  expect((await t.dispatch(t.request)).isError).toBe(true);
  expect(reviewers()).toHaveLength(0);
});

it("never confuses equal directory names across sessions or a later goal with the original receipt", async () => {
  const a = await setup();
  const b = await setup();
  expect(a.request.review_delivery_version).not.toBe(b.request.review_delivery_version);
  expect((await b.dispatch(a.request)).isError).toBe(true);
  await a.finish();
  const next = await begin("只解释一下。", a.id);
  expect((await next.invoke("dispatch_task", a.request)).isError).toBe(true);
  expect(reviewers()).toHaveLength(0);
});

it.each([params.csv, "results-v1/figure.png", ...paths])("refuses version review after %s changes", async path => {
  const t = await setup();
  await appendFile(join(t.cwd, path), "altered");
  expect((await t.dispatch(t.request)).isError).toBe(true);
  expect(reviewers()).toHaveLength(0);
});

it("keeps a plain draft text-only even after run_delivery", async () => {
  const t = await setup();
  expect((await t.dispatch({ to: "auditor", content: "review", review_text: "plain text" })).isError).toBeFalsy();
  await wait();
  expect(reviewers().every(a => a.allowedToolNames.length === 1 && a.allowedToolNames[0] === "complete_task")).toBe(true);
  expect(manager.getSessionState(t.id)?.researchProgress?.review?.target).toBe("reply");
});
