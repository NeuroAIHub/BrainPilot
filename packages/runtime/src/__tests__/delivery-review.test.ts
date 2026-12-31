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


const paths = ["figure.csv","report.md","deliver.py","plot_individuals.py"].map(f => "results-v1/" + f);
const draft = "根据 synthetic-theta.csv，2/3 完成随访，+2.5。仅复核汇总与代码。";
const submission = draft + "\n\n" + paths.join("\n");
const auditors = () => [...agents.values()].filter(a => a.agentName.startsWith("bp-review-"));
const waitForBoth = () => vi.waitFor(() => expect(auditors().filter(a => locks.has(a.sessionId + a.agentName))).toHaveLength(2));
function auditor(scope = "data") {
  const a = auditors().find(p => p.systemPrompt.includes('"scope":"' + scope + '"'))!;
  const tool = (name: string) => a.systemTools.find(t => t.name === name)!;
  const read = (path: string) => tool("read_review_file").execute({path});
  async function finish(verdict = "PASS") {
    const task_id = a.systemPrompt.match(/task_\d+/)![0];
    const version = a.systemPrompt.match(/"version":"([a-f0-9]+)"/)![1]!;
    const result = await tool("complete_task").execute({ task_id, outcome: "final",
      reply: JSON.stringify({ scope, version, verdict, evidence: ["checked table and methods"], unchecked: [] }) });
    locks.get(a.sessionId + a.agentName)?.resolve();
    return result;
  }
  return { a, read, finish };
}
const dispatch = (t: Awaited<ReturnType<typeof begin>>, review_text = submission) =>
  t.invoke("dispatch_task", { to: "auditor", content: "check supplied evidence", review_text });

async function setup() {
  vi.mocked(runPairedDelivery).mockImplementation(fixture);
  const t = await begin();
  await t.read();
  await t.invoke("save_delivery_scripts");
  const response = await t.run();
  expect(response.isError).not.toBe(true);
  expect(JSON.parse(response.content[0]!.text).nextStep.endsWith("\n\n" + paths.join("\n"))).toBe(true);
  const state = () => manager.getSessionState(t.id)?.researchProgress?.review;
  return { ...t, state };
}

it("binds only this delivery's four explicit texts, in any order, to both independent checks", async () => {
  const t = await setup();
  const text = draft + "\n\n" + [...paths].reverse().map(p => "- \x60" + p + "\x60").join("\n");
  const result = await Promise.all([dispatch(t, text), dispatch(t)]);
  expect(result.filter(r => !r.isError)).toHaveLength(1);
  await waitForBoth();
  expect(t.state()?.target).toBe("file");
  for (const scope of ["methods", "data"]) {
    const r = auditor(scope);
    expect(r.a.allowedToolNames).toEqual(["complete_task", "read_review_file"]);
    for (const p of [params.csv,"results-v1/figure.png","results-v1/.hidden","results-v2/report.md","../report.md"]) {
      expect((await r.read(p)).isError).toBe(true);
    }
    for (const p of paths) {
      expect((await r.read(p)).content[0]!.text).toBe(await readFile(join(t.cwd, p), "utf8"));
    }
    expect((await r.finish()).isError).not.toBe(true);
  }
  expect(t.state()?.state).toBe("reviewed");
  expect(JSON.stringify(t.state())).not.toContain(params.csv);
  await appendFile(join(t.cwd, params.csv),"changed");
  expect(t.state()?.state).toBe("changed");
});

it("never treats partial, duplicate, linked or mixed submissions as a file grant", async () => {
  const t = await setup();
  for (const text of [paths.join("\n"),submission.slice(0,submission.lastIndexOf("\n")),
    submission.replace(paths[0]!, paths[1]!), submission.replace("results-v1","another"),
    submission.replace(paths[2]!, "[link](https://example.invalid/deliver.py)"),
    ...[params.csv,"extra.csv","results-v1/figure.png","../secret","other/notes.txt",".hidden/private"].map(p => p+"\n"+submission)]) {
    expect((await dispatch(t, text)).isError).toBe(true);
  }
  expect(auditors()).toHaveLength(0);
  expect((await dispatch(t, draft)).isError).not.toBe(true);
  await waitForBoth();
  expect(t.state()?.target).toBe("reply");
  for (const a of auditors()) expect(a.allowedToolNames).toEqual(["complete_task"]);
});

it.each(["PASS","BLOCK","REVISE"])("keeps an incomplete %s blocked even if the producer rewords the draft", async verdict => {
  const t = await setup();
  expect((await dispatch(t)).isError).not.toBe(true);
  await waitForBoth();
  for (const scope of ["methods", "data"]) {
    const r = auditor(scope);
    for (const p of paths.slice(0,scope === "methods" ? 3 : 4)) await r.read(p);
    await r.finish(verdict);
  }
  expect(t.state()?.state).toBe("blocked");
  for (const text of [submission, "Revision: " + submission, "Revision: " + draft]) {
    expect((await dispatch(t, text)).isError).toBe(true);
  }
  expect(t.state()?.state).toBe("blocked");
  expect(auditors()).toHaveLength(2);
});

it.each([params.csv,"results-v1/figure.png", ...paths])("rejects a changed %s before submission", async p => {
  const t = await setup();
  await appendFile(join(t.cwd, p), "changed");
  expect((await dispatch(t)).isError).toBe(true);
  expect(auditors()).toHaveLength(0);
});

it.each(["read","write","bash","skill_search","stop","image","script"])("denies stale access and credit after %s changes", async what => {
  const t = await setup();
  const allowed = t.p.allowedToolNames;
  const index = allowed.indexOf("read");
  allowed.splice(index,1);
  expect((await dispatch(t)).isError).toBe(true);
  allowed.push("read");
  expect((await dispatch(t)).isError).not.toBe(true);
  await waitForBoth();
  const a = auditor();
  for (const p of paths) expect((await a.read(p)).isError).toBeFalsy();
  if (what === "stop") await manager.interrupt(t.id);
  else if (what === "image" || what === "script") {
    await appendFile(join(t.cwd, "results-v1", what === "image" ? "figure.png" : "deliver.py"),"changed");
  } else allowed.splice(allowed.indexOf(what),1);
  expect((await a.read(paths[0]!)).isError).toBe(true);
  expect((await a.finish()).isError).toBe(true);
  expect(t.state()?.state).not.toBe("reviewed");
});

it("a failed correction or another session cannot inherit a previous file grant", async () => {
  const a = await setup();
  await a.finish();
  const b = await begin(second, a.id);
  await b.read();
  await b.invoke("save_delivery_scripts");
  expect((await b.run({ csv: "missing.csv", version: "results-v2" })).isError).toBe(true);
  const c = await begin();
  for (const t of [b,c]) {
    expect((await dispatch(t)).isError).not.toBe(true);
    await vi.waitFor(() => expect(auditors().filter(r => r.sessionId === t.id)).toHaveLength(2));
    expect(manager.getSessionState(t.id)?.researchProgress?.review?.target).toBe("reply");
  }
  expect(auditors().every(a => !a.allowedToolNames.includes("read_review_file"))).toBe(true);
});

it("rechecks the session's skill_search toggle before dispatch and each reviewer operation", async () => {
  const t = await setup();
  const toggle = async (enabled: boolean) => writeFile(join(root, "bp_template", "tool_toggles.json"),
    JSON.stringify({ skill_search: enabled }));
  await toggle(false);
  expect((await dispatch(t)).isError).toBe(true);
  await toggle(true);
  expect((await dispatch(t)).isError).toBeFalsy();
  await waitForBoth();
  const a = auditor();
  expect((await a.read(paths[0]!)).isError).toBeFalsy();
  await toggle(false);
  expect((await a.read(paths[1]!)).isError).toBe(true);
  expect((await a.finish()).isError).toBe(true);
});
