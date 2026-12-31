import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";
import { deliveryScripts } from "../tools/delivery-activation.js";
import { runPairedDelivery } from "../tools/delivery-runner.js";
import type { PiAgentEvent } from "../types.js";

vi.mock("../tools/delivery-runner.js", () => ({
  PairedDeliveryError: class extends Error {},
  runPairedDelivery: vi.fn(),
}));

const question = "本次对话附件：synthetic-beta.csv\n\n请把附件里每只鼠的前后数据画成配对图，提供可重跑的脚本和中文报告。";
const csv = ".attachments/synthetic-beta.csv";
const files = ["draft/deliver.py", "draft/figure.csv", "draft/plot_individuals.py", "draft/report.md"];
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
type Args = Parameters<typeof mockAgentFactory>[0];
const tool = (a: Args, name: string) => a.systemTools.find(t => t.name === name)!;
const agents = new Map<string, Args>();
const ends = new Map<string, () => void>();
const releases = new Map<string, () => void>();
const restrictions = new Map<string, string[]>();
const review = (scope: string) => [...agents.values()].find(a =>
  a.agentName.startsWith("bp-review-") && a.systemPrompt.includes('"scope":"' + scope + '"'))!;
let manager: SessionManager;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bp-review-"));
  manager = new SessionManager({ dataRoot: root, persist: false, systemPluginEnv: {}, agentFactory: async args => {
    const session = await mockAgentFactory(args);
    const name = args.agentName;
    const gate = Promise.withResolvers<void>();
    releases.set(name, gate.resolve);
    session.prompt = async () => { agents.set(name, args); await gate.promise; };
    session.abort = async () => gate.resolve();
    session.subscribe = listener => {
      ends.set(name, () => listener({ type: "turn_end" } as PiAgentEvent));
      return () => {};
    };
    session.setActiveToolsByName = names => restrictions.set(name, names);
    return session;
  } });
  vi.mocked(runPairedDelivery).mockImplementation(async job => {
    const data = await readFile(join(job.workspace, job.csv));
    await mkdir(join(job.workspace, "draft"));
    const outputs = [];
    for (const path of [...files, "draft/figure.png"]) {
      const text = Buffer.from("synthetic " + path + "\n");
      await writeFile(join(job.workspace, path), text, { flag: "wx" });
      outputs.push({ path, bytes: text.length, sha256: hash(text) });
    }
    return { files: outputs, exitCode: 0, inputSha256: hash(data) };
  });
});

afterEach(async () => {
  for (const release of releases.values()) release();
  await manager.shutdownAndSave();
  for (const map of [agents, ends, releases, restrictions]) map.clear();
  await rm(root, { recursive: true, force: true });
});

async function setup() {
  const { id } = await manager.createSession({ domainResources: "full" });
  const cwd = join(root, "workspaces", id);
  await mkdir(join(cwd, ".attachments"), { recursive: true });
  await writeFile(join(cwd, csv), "id,group,time,value\nA,a,pre,2\nA,a,post,3\n");
  expect((await manager.sendMessage(id, question)).accepted).toBe(true);
  await vi.waitFor(() => expect(agents.has("principal")).toBe(true));
  const p = agents.get("principal")!;
  await p.renderMethodReference?.(question, false);
  for (const f of deliveryScripts) {
    await tool(p, "skill_search").execute({ mode: "browse", relative_path: f.relativePath });
  }
  await tool(p, "save_delivery_scripts").execute({});
  const reply = await tool(p, "run_delivery").execute({
    csv, id: "id", group: "group", time: "time", value: "value", before: "pre", after: "post", lang: "zh", version: "draft",
  });
  expect(reply.isError).toBeFalsy();
  const request = JSON.parse(reply.content[0]!.text).versionReviewRequest;
  expect((await tool(p, "dispatch_task").execute(request)).isError).toBeFalsy();
  await vi.waitFor(() => expect([review("data"), review("methods")].every(Boolean)).toBe(true));
  return { id, status: () => manager.getSessionState(id)?.researchProgress?.review };
}

it("declares and enforces exactly four files without echoing bad arguments or accepting a fifth field", async () => {
  await setup();
  const a = review("data");
  const read = tool(a, "read_review_file");
  expect(read.parameters).toEqual({ type: "object", properties: { path: { type: "string", enum: files } },
    required: ["path"], additionalProperties: false });
  for (const bad of [{}, { path: 3 }, { path: csv }, { path: "draft/figure.png" }, { path: "../draft/report.md" },
    { path: "other/report.md" }, { path: files[0], extra: "do-not-echo" }]) {
    const rejected = await read.execute(bad);
    expect(rejected.isError).toBe(true);
    const text = rejected.content[0]!.text;
    expect(text).toMatch(/^Not read\./);
    expect(text).not.toMatch(/draft\/|attachments|extra|do-not-echo|other\//);
    expect(() => read.prepareArguments!(bad)).toThrow(text);
  }
  for (const path of files) {
    const args = { path };
    expect(read.prepareArguments!(args)).toBe(args);
    expect((await read.execute(args)).content[0]!.text).toBe("synthetic " + path + "\n");
  }
  ends.get(a.agentName)!();
  expect(restrictions.get(a.agentName)).toEqual(["complete_task"]);
  expect(restrictions.has(review("methods").agentName)).toBe(false);
});

it("counts consecutive stalled turns per reviewer and never credits duplicate reads as progress", async () => {
  const { status } = await setup();
  const data = review("data");
  const read = tool(data, "read_review_file");
  const end = ends.get(data.agentName)!;
  for (let i = 0; i < 2; i++) {
    expect((await read.execute({})).isError).toBe(true);
    end();
  }
  for (let i = 0; i < 4; i++) {
    expect((await read.execute({ path: files[0] })).isError).toBeFalsy();
    end();
  }
  await vi.waitFor(() => expect(status()?.scopes.find(s => s.scope === "data")?.state).toBe("blocked"));
  expect((await read.execute({ path: files[1] })).isError).toBe(true);
  expect((await tool(review("methods"), "read_review_file").execute({ path: files[1] })).isError).toBeFalsy();
});

it("never reopens the review on a late read or completion after interruption", async () => {
  const { id, status } = await setup();
  const a = review("methods");
  expect(await manager.interrupt(id)).toBe(true);
  expect((await tool(a, "read_review_file").execute({ path: files[0] })).isError).toBe(true);
  expect((await tool(a, "complete_task").execute({
    task_id: a.systemPrompt.match(/task_\d+/)![0], reply: "late",
  })).isError).toBe(true);
  expect(status()?.state).toBe("blocked");
});
