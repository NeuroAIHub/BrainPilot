import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SessionStateSnapshotSchema, TaskRecordSchema, type AgUiEvent } from "@brainpilot/protocol";
import { SessionManager } from "../session-manager.js";
import { createServer } from "../server.js";
import { isSubstantiveScientificExecutionRequest } from "../extensions/principal-workflow-guard.js";
import type { AgentSessionFactory, PiAgentEvent, PiMessage } from "../types.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

type Setup = Parameters<AgentSessionFactory>[0];
function tool(agent: Setup, name: string) {
  return agent.systemTools.find((item) => item.name === name)!;
}

async function setup(opts: { disabled?: boolean; persist?: boolean; streaming?: boolean; failData?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "bp-roles-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const agents = new Map<string, Setup>();
  const prompts: Array<{ name: string; text: string }> = [];
  const queued: PiMessage[] = [];
  const release = Promise.withResolvers<void>();
  const gates = new Map<string, () => void>();
  let consume!: () => void;
  const factory: AgentSessionFactory = async (args) => {
    const name = args.agentName;
    agents.set(name, args);
    let streaming = false;
    let emit!: (event: PiAgentEvent) => void;
    let finish!: () => void;
    const principal = name === "principal";
    const review = name.startsWith("bp-review-");
    if (opts.failData && review && args.systemPrompt.includes('"scope":"data"')) throw new Error("unavailable");
    if (principal) consume = () => emit({ type: "message_start", message: queued.shift()! });
    return {
      sessionId: args.sessionId, get isStreaming() { return streaming; }, canQueue: true,
      subscribe(fn) { emit = fn; return () => {}; },
      async queueUserMessage(text, delivery, current, onQueued) {
        if (!current()) return "task_changed";
        const msg = { role: "user", content: [{ type: "text", text }] };
        onQueued(msg);
        if (delivery === "steer") queued.unshift(msg);
        else queued.push(msg);
        return "queued";
      },
      async prompt(text, options) {
        prompts.push({ name, text });
        if (options?.streamingBehavior) return;
        streaming = true;
        emit({ type: "turn_start" });
        if (principal && opts.streaming) await release.promise;
        if (review) {
          await new Promise<void>((resolve) => { finish = resolve; gates.set(name, resolve); });
        }
        streaming = false;
        emit({ type: "agent_end", messages: [] });
      },
      setThinkingLevel() {}, async abort() { if (principal) release.resolve(); finish?.(); }, dispose() {},
    };
  };
  const manager = new SessionManager({ persist: !!opts.persist, dataRoot: root, agentFactory: factory,
    systemPluginEnv: opts.disabled ? { BP_EXPERIMENT_DISABLE_PLUGINS: "org.brainpilot.auditor" } : {} });
  cleanups.push(async () => { for (const finish of gates.values()) finish(); release.resolve(); await manager.shutdownAndSave(); });
  await manager.createSession({ id: "s" });
  const events: AgUiEvent[] = [];
  manager.subscribe("s", (event) => events.push(event));
  const { app } = createServer({ manager });
  const post = async (body: unknown) => {
    const res = await app.request("/sessions/s/messages", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body) });
    return res.json() as Promise<{ accepted: boolean; runId: string; reason?: string }>;
  };
  const { runId } = await post({ content: "请用 A.csv 训练分类模型", data: { uuid: "question-a" } });
  const pi = agents.get("principal")!;
  const dispatch = (to: string, content: string, params = {}) => tool(pi, "dispatch_task").execute({ to, content, ...params });
  const expert = (task_id: string, outcome = "final", artifacts?: string[]) =>
    tool(agents.get("engineer")!, "complete_task").execute({ task_id, outcome, reply: "reported N=5", artifacts });
  const state = () => manager.getSessionState("s")!.researchProgress!;
  const reviews = () => [...agents.values()].filter((item) => item.agentName.startsWith("bp-review-"));
  const check = async (scope: string, files: string[] = [], verdict = "PASS") => {
    const auditor = reviews().find((item) => item.systemPrompt.includes('"scope":"' + scope + '"'))!;
    const task_id = auditor.systemPrompt.match(/task_\d+/)![0];
    const version = auditor.systemPrompt.match(/"version":"([a-f0-9]+)"/)![1]!;
    for (const path of files) expect((await tool(auditor, "read_review_file").execute({ path })).isError).toBeFalsy();
    const result = await tool(auditor, "complete_task").execute({
      task_id, outcome: "final", reply: JSON.stringify({ scope, version, verdict,
        evidence: ["n=5 checked"], unchecked: [] }),
    });
    gates.get(auditor.agentName)!();
    return result;
  };
  return { manager, agents, post, pi, runId, prompts, dispatch, expert, state, reviews, check,
    root, events, consume: () => consume(), app };
}

describe("goal ownership at the user and tool boundaries", () => {
  it("retains explanations but detects a separate execution request", () => {
    expect(isSubstantiveScientificExecutionRequest("请解释分类模型，然后用 B.csv 训练分类模型")).toBe(true);
    expect(isSubstantiveScientificExecutionRequest("Explain the model, then train a classifier on this dataset")).toBe(true);
    expect(isSubstantiveScientificExecutionRequest("请解释分类模型")).toBe(false);
  });

  it("switches only on consumption, does not count late A for B and revises the same work on steer", async () => {
    const { dispatch, expert, pi, state, post, consume, prompts, runId, manager } = await setup({ streaming: true });
    const a = state();
    await dispatch("engineer", "train model A.csv");
    expect((await dispatch("engineer", "train model A.csv")).isError).toBe(true);
    expect(manager.listTasks("s")).toHaveLength(1);
    expect(state().contributors[0]?.state).toBe("working");
    expect(pi.principalWorkflowGuard!.renderState()).toBe("");
    await post({ content: "请用 B.csv 训练模型", data: { uuid: "question-b" } });
    expect(state().workId).toBe(a.workId);
    consume();
    const b = state();
    expect(b.workId).not.toBe(a.workId);
    expect(b.contributors).toEqual([]);
    expect(pi.principalWorkflowGuard!.renderState()).toContain("principal_workflow_state");
    await expert("task_000001");
    await vi.waitFor(() => expect(manager.listTasks("s")[0]?.status).toBe("replied"));
    expect(state().contributors).toEqual([]);
    expect(prompts.filter((p) => p.name === "principal")).toHaveLength(1);
    expect((await dispatch("auditor", "check old", { review_task_id: "task_000001" })).isError).toBe(true);
    await dispatch("engineer", "train model A.csv");
    expect(pi.principalWorkflowGuard!.hasQualifyingDelegation()).toBe(false);
    await dispatch("engineer", "train model B.csv");
    await expert("task_000003");
    expect(state().contributors).toEqual([{ role: "engineer", state: "working" }, { role: "engineer", state: "returned" }]);
    await post({ type: "adjust_task", session_id: "s", run_id: runId, adjustment: "只保留图", data: { uuid: "rev" } });
    expect(state().revision).toBe(1);
    consume();
    expect(state()).toMatchObject({ workId: b.workId, revision: 2, contributors: [] });
    expect(state().sequence).toBeGreaterThan(b.sequence);
  });

  it.each(["blocked", "partial", "cancelled"])("keeps %s separate from a final handoff", async (stateName) => {
    const { dispatch, expert, pi, state, manager } = await setup({ streaming: true });
    await dispatch("engineer", "train A.csv");
    if (stateName === "cancelled") await manager.cancelTask("s", "principal", "task_000001", "withdrawn");
    else await expert("task_000001", stateName);
    expect(state().contributors[0]?.state).toBe(stateName);
    expect(pi.principalWorkflowGuard!.hasQualifyingDelegation()).toBe(false);
    expect((await dispatch("auditor", "check", { review_task_id: "task_000001" })).isError).toBe(true);
  });

  it("uses separate locked sessions, returns one aggregate after all scopes, never exposes private verdicts", async () => {
    const { dispatch, state, reviews, check, events, manager, post, prompts, app } = await setup();
    const args = { review_text: "submitted draft" };
    expect((await dispatch("auditor", "check", args)).isError).toBeFalsy();
    await vi.waitFor(() => expect(reviews()).toHaveLength(2));
    expect(new Set(reviews().map((a) => a.historyPath)).size).toBe(2);
    for (const reviewer of reviews()) {
      expect(reviewer.allowedToolNames).toEqual(["complete_task"]);
      expect(reviewer.suppressCoordinationHooks).toBe(true);
      expect(reviewer.skillPaths).toBeUndefined();
      expect((await post({ agent: reviewer.agentName, content: "spoof" })).accepted).toBe(false);
      await expect(manager.ensureAgent("s", reviewer.agentName)).rejects.toThrow("reserved");
      expect((await dispatch(reviewer.agentName, "spoof")).isError).toBe(true);
      const taskId = reviewer.systemPrompt.match(/task_\d+/)![0];
      expect((await manager.resumeTask("s", "principal", taskId)).resumed).toBe(false);
      expect((await manager.requestWrapUp("s", reviewer.agentName, taskId)).wrapped).toBe(false);
      await expect(manager.cancelTask("s", "principal", taskId, "spoof")).rejects.toThrow();
      expect((await app.request("/sessions/s/tasks/" + taskId + "/resume", {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      })).status).toBe(404);
    }
    expect((await dispatch("auditor", "duplicate", args)).isError).toBe(true);
    expect((await check("data")).isError).toBeFalsy();
    expect(state().review?.state).toBe("checking");
    expect(prompts.filter((p) => p.name === "principal")).toHaveLength(1);
    expect((await check("methods")).isError).toBeFalsy();
    await vi.waitFor(() => expect(prompts.filter((p) => p.name === "principal")).toHaveLength(2));
    expect(state().review?.state).toBe("reviewed");
    expect(state().review?.scopes.map((s) => s.state)).toEqual(["pass", "pass"]);
    const snapshot = SessionStateSnapshotSchema.parse(await (await app.request("/sessions/s/state")).json());
    expect(snapshot.researchProgress).toEqual(state());
    expect(events).toContainEqual(expect.objectContaining({ type: "CUSTOM", name: "session_state",
      value: expect.objectContaining({ researchProgress: state() }) }));
    for (const task of manager.listTasks("s")) TaskRecordSchema.parse(task);
    const exposed = JSON.stringify([manager.listTasks("s"), manager.recentEvents("s"), events]);
    expect(exposed).not.toContain("bp-review-");
    expect(exposed).not.toContain("n=5 checked");
    expect(exposed).not.toContain("submitted draft");
  });

  it("does not mark an entire group as reviewed when sources could not be retrieved", async () => {
    const { dispatch, reviews, check, state } = await setup();
    await dispatch("auditor", "verify", { review_text: "test draft", review_scopes: ["data", "methods", "sources"] });
    await vi.waitFor(() => expect(reviews()).toHaveLength(3));
    for (const scope of ["data", "methods", "sources"]) await check(scope);
    expect(state().review?.state).toBe("blocked");
    expect(state().review?.scopes.map((s) => s.state)).toEqual(["pass", "pass", "blocked"]);
  });

  it("requires exact current files, restores verified evidence and withdraws credit after an edit", async () => {
    const { root, dispatch, reviews, check, state, expert, manager } = await setup({ persist: true, streaming: true });
    const artifact = join(root, "workspaces", "s", "result.txt");
    await writeFile(artifact, "n=5");
    await dispatch("engineer", "train A.csv");
    await expert("task_000001", "final", ["result.txt"]);
    await dispatch("auditor", "verify", { review_task_id: "task_000001", review_scopes: ["data"] });
    await vi.waitFor(() => expect(reviews()).toHaveLength(1));
    const reviewer = reviews()[0]!;
    expect(reviewer.allowedToolNames).toEqual(["complete_task", "read_review_file"]);
    expect((await tool(reviewer, "read_review_file").execute({ path: "../other" })).isError).toBe(true);
    await check("data", ["result.txt"]);
    expect(state().review).toMatchObject({ state: "reviewed", target: "file", taskId: "task_000001" });
    await manager.emergencySaveAll();
    await cleanups.pop()!();
    const restored = new SessionManager({ dataRoot: root, persist: true, agentFactory: async () => { throw new Error("unexpected wake"); } });
    cleanups.push(async () => restored.shutdownAndSave());
    await restored.restoreFromDisk();
    const read = () => restored.getSessionState("s")?.researchProgress?.review;
    expect(read()?.state).toBe("reviewed");
    await writeFile(artifact, "n=6");
    expect(read()?.state).toBe("changed");
    expect(read()?.scopes[0]?.state).toBe("blocked");
  });

  it("cannot route around disabled review or a stopped session", async () => {
    const off = await setup({ disabled: true });
    expect((await off.dispatch("auditor", "review", { review_text: "draft" })).isError).toBe(true);
    expect(off.reviews()).toHaveLength(0);
    const live = await setup({ streaming: true });
    await live.dispatch("auditor", "review", { review_text: "draft" });
    await vi.waitFor(() => expect(live.reviews()).toHaveLength(2));
    await live.manager.interrupt("s");
    expect(live.state().review?.state).toBe("blocked");
    expect((await live.dispatch("auditor", "try again", { review_text: "more" })).isError).toBe(true);
  });

  it("keeps derived outputs in scope and downgrades a new handoff to draft", async () => {
    const { dispatch, expert, prompts, reviews, check, state } = await setup({ streaming: true });
    await dispatch("engineer", "calculate and save results.csv");
    await expert("task_000001");
    await vi.waitFor(() => expect(prompts.some((item) => item.name === "principal" && item.text.includes("reported N=5"))).toBe(true));
    expect(state().contributors[0]?.state).toBe("returned");
    await dispatch("auditor", "check", { review_task_id: "task_000001", review_scopes: ["methods"] });
    await vi.waitFor(() => expect(reviews()).toHaveLength(1));
    await check("methods");
    expect(state().review?.state).toBe("reviewed");
    await dispatch("engineer", "inspect derived.tsv");
    await expert("task_000003");
    expect(state().review).toMatchObject({ state: "draft", taskId: "task_000003" });
    expect((await dispatch("auditor", "again", { review_task_id: "task_000001", review_scopes: ["methods"] })).isError).toBe(true);
  });

  it("privately hands the Principal valid revisions even if another reviewer fails", async () => {
    const { dispatch, reviews, check, state, prompts, events } = await setup({ failData: true });
    await dispatch("auditor", "review", { review_text: "submitted draft" });
    await vi.waitFor(() => expect(reviews()).toHaveLength(2));
    await check("methods", [], "REVISE");
    await vi.waitFor(() => expect(prompts.some((item) => item.name === "principal"
      && item.text.includes("methods finding: n=5 checked"))).toBe(true));
    expect(state().review?.state).toBe("blocked");
    expect(state().review?.scopes.map((item) => item.state)).toEqual(["blocked", "revise"]);
    expect(JSON.stringify(events)).not.toContain("n=5 checked");
    expect((await dispatch("auditor", "again", { review_text: "submitted draft" })).isError).toBe(true);
  });

  it("holds an older handoff that lands between queue acceptance and consumption", async () => {
    const { dispatch, expert, state, post, consume, prompts, manager } = await setup({ streaming: true });
    await dispatch("engineer", "calculate A.csv");
    await post({ content: "请用 B.csv 训练分类模型", data: { uuid: "b" } });
    await expert("task_000001");
    expect(manager.taskNotificationCount("s", "principal")).toBe(1);
    expect(state().contributors[0]?.state).toBe("returned");
    consume();
    await vi.waitFor(() => expect(manager.taskNotificationCount("s", "principal")).toBe(0));
    expect(prompts.filter((p) => p.name === "principal")).toHaveLength(1);
    expect(state().contributors).toEqual([]);
  });
});
