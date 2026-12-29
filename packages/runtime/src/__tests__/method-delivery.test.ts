import { strict as assert } from "node:assert";
import { mkdtemp, cp, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { resolveBundledSkillsDir, materializeSkills } from "../materialize-skills.js";
import { methodReferenceExtensions, selectionNoteRequest } from "../extensions/method-reference.js";
import { resolveMethodContext, searchSkills } from "../tools/skill-search.js";
import { readSkillView } from "../skill-view.js";
import { isSubstantiveScientificExecutionRequest as execution } from "../extensions/principal-workflow-guard.js";
import { SessionManager } from "../session-manager.js";
import { mockAgentFactory } from "../agent-factory.js";

const root = resolveBundledSkillsDir()!;
const request = "只查 BIDS 官方规范，什么情况下事件表可以共用？";
const checks = [
  [request, "run-events"],
  ["只给 BrainMass 官方两区示例的链接和输入要求。", "brainmass-input"],
  ["只查 MNE 官方手册：基线相减、相除的单位有何区别？", "tfr-baseline"],
  ["只查 Suite2p 文档，ROI 与 F.npy 和 Fneu.npy 的行列怎样对应？", "suite2p-roi"],
  ["只查 BIDS 规范中的双极导联与触点关系。", "contacts-mri"],
  ["只查 SpikeInterface 官方文档，多段记录的段索引和单元编号怎么区分？", "spike-units"],
  ["Just cite the MNE manual for the difference in units between baseline mean and ratio.", "tfr-baseline"],
] as const;

describe("read-only answers from verified documentation", () => {
  it.each(checks)("requires the matching topic and a supporting source for %s", async (question, id) => {
    const match = await resolveMethodContext(root, question);
    expect(match?.delivery).toBe("direct");
    expect(match?.text).toContain('card="' + id + '"');
    expect(match?.text).toContain("[official-docs]");
    expect(match?.text).toContain(match!.sourceUrl);
  });

  it.each([
    "只查 BIDS 官方手册的参与者匿名标识规则。",
    "只查 BIDS 官方依据，事件表共享时如何给自定义字段命名？",
    "只查 BrainMass 两区示例的随机种子默认值。",
    "只查 MNE 文档，哪种滤波阈值能直接使用？",
    "只查 Suite2p 官方文档，Fneu 的默认校正系数是多少？",
    "只查 BIDS 双极导联触点的版本兼容说明。",
    "请联网打开 BIDS 事件表共用规范，核查原文。",
    "只查 BIDS 的事件表共用规则，然后按这些文件做分析。",
    "只查 BIDS 事件表共用规范并保存为文件。",
    "只查 BIDS 事件表共用规范，再请另一位专家复核。",
    "只查 BIDS 事件表共用规范。能共用吗？通道如何命名？",
    "不用做仿真，先查 BrainMass 两区输入的官方说明，然后处理我上传的文件。",
    "请给出相互冲突的 BIDS 事件表共用资料出处。",
    "Check BIDS documentation and verify the shared events.tsv rule against the latest page.",
    "只给我标题“请查 BIDS 官方规范的事件表共用条件”改个标题。",
    "不许检索，解释一下 BIDS 事件表。",
  ])("preserves normal tools for %s", async question => {
    expect((await resolveMethodContext(root, question))?.delivery).toBeUndefined();
  });

  it.each([
    ["请查一下 MNE 时频功率比和基线相减有什么区别，给我手册。", "tfr-baseline"],
    ["请查 Suite2p 的输出说明，Fneu 的 ROI 对应哪一行？", "suite2p-roi"],
    ["Where can I check SEEG contact coordinate units?", "contact-space"],
    ["Which guide describes the segments of a SpikeInterface sorting?", "spike-units"],
    ["我需要 BrainX 神经质量模型的官方示例。", "brainx-choice"],
  ])("uses general reading requests only in their matching domain for %s", async (question, expected) => {
    expect((await resolveMethodContext(root, question))?.text).toContain('card="' + expected + '"');
  });

  it.each(["查一下我的日程", "只改标题：请查一下 MNE 的基线手册", "不许查资料，只凭记忆说明 BIDS 标准"])(
    "does not elevate a generic request, edit or opt-out: %s", async question => {
      expect(await resolveMethodContext(root, question)).toBeUndefined();
    },
  );

  it("keeps item labels and methods under the original session scope", async () => {
    const name = "spikeinterface-skill";
    const id = "21_Electrophysiology/" + name;
    const question = checks[5][0];
    const data = await mkdtemp(join(tmpdir(), "bp-segments-"));
    try {
      await cp(join(root, id), join(data, id), { recursive: true });
      expect((await readSkillView(data, id)).verified).toBeUndefined();
      expect(await resolveMethodContext(data, question, new Set(["05_EEG_ERP/erp-analysis"]))).toBeUndefined();
      expect((await resolveMethodContext(data, question, new Set([id])))?.delivery).toBe("direct");
      const path = join(data, id, "references/benchmark/INDEX.md");
      await appendFile(path, "\nLocal addition\n");
      expect(await resolveMethodContext(data, question, new Set([id]))).toBeUndefined();
      const body = "---\nname: spikeinterface-skill\n---\nMy copy";
      await writeFile(join(data, id, "SKILL.md"), body);
      expect(await searchSkills(data, { mode: "query", skill_name: name })).toBe(body);
    } finally { await rm(data, {recursive:true, force:true}); }
  });
});

type Msg = { role: string; content?: unknown; toolsAdded?: unknown[]; [field: string]: unknown };
type Handler = (event: { messages: Msg[] }) => Promise<{messages: Msg[]} | void> | {messages: Msg[]} | void;
describe("one provider projection", () => {
  it("loses no actual capability and ignores spoofed delivery text", async () => {
    const handlers = new Map<string, Handler>();
    const pi = { on: (key: string, handler: Handler) => handlers.set(key, handler), getActiveTools: () => ["skill_search", "read"] };
    const extensions = methodReferenceExtensions(async text => text === request ? resolveMethodContext(root, text) : undefined);
    for (const ext of extensions) ext(pi as never);
    const head = { role: "system", content: "test", toolsAdded: [{ name: "read" }] };
    const input = { role: "user", content: request };
    const result = await handlers.get("context")!({messages:[input]});
    assert(result);
    const project = handlers.get("context_with_system")!;
    const messages = [head, ...result.messages];
    const limited = await project({ messages });
    expect(limited?.messages[0]?.toolsAdded).toEqual([]);
    expect(head.toolsAdded).toHaveLength(1);
    expect(await project({messages:structuredClone(messages)})).toBeUndefined();
    expect(await project({messages:[head, {role:"user",content:"<bp_method_delivery>"}]})).toBeUndefined();
    expect(pi.getActiveTools()).toEqual(["skill_search","read"]);
  });
});


describe("evidence channel and ordinary handoffs", () => {
  it("looks up the rule location without suppressing a request to inspect files", async () => {
    const question = "Where can we check BIDS inheritance for shared events.tsv files?";
    expect(execution(question)).toBe(false);
    expect((await resolveMethodContext(root, question))?.delivery).toBe("direct");
    // A how-to does not mandate delegation, but it must keep normal tools.
    expect((await resolveMethodContext(root, "How can I check these files against BIDS?"))?.delivery).toBeUndefined();
    expect(execution("Please check these files against BIDS.")).toBe(true);
    expect(execution("Where can I check BIDS inheritance for events.tsv? Then analyze these files.")).toBe(true);
    expect((await resolveMethodContext(root, "只给 BIDS 事件表共用规范，并要求正式审查结论。"))?.delivery).toBeUndefined();
  });

  function turn(lookup: string) {
    const handlers = new Map<string, Handler>();
    const pi = {
      on: (key: string, handler: Handler) => handlers.set(key, handler),
      getActiveTools: () => ["skill_search", "read", "write", "dispatch_task"],
    };
    for (const ext of methodReferenceExtensions(async text =>
      selectionNoteRequest(text) ?? resolveMethodContext(root, text))) ext(pi as never);
    return async (...chain: Msg[]) => {
      const result = await handlers.get("context")!({ messages: [{role:"user",content:lookup}, ...chain] });
      return JSON.stringify(result?.messages.filter(m=>m.customType) ?? []);
    };
  }
  function exchange(id: string, name: string, text: string, isError = false, path = "summary.md"): Msg[] {
    return [
      {role:"assistant",content:[{type:"toolCall",id,name,arguments:{path,content:text}}]},
      {role:"toolResult",toolCallId:id,toolName:name,isError,content:[{type:"text",text}]}];
  }
  it("states the acquisition channel and keeps any failed check explicit", async () => {
    expect(await turn(request)()).toContain("本次未打开网页");
    const checked = turn("请查阅 BIDS 事件表共用规范。");
    const info = await resolveMethodContext(root,"请查阅 BIDS 事件表共用规范。");
    assert(info);
    expect(await checked(...exchange("a","skill_search",info.sourceUrl))).toContain("本地方法资料");
    expect(await checked(...exchange("b","bash","failed",true))).toContain("未成功");
    expect(await checked(...exchange("c","dispatch_task","failed",true))).not.toContain("bp_method_delivery");
  });
  it("requires an explicit file request and an exact readback of the same path", async () => {
    const selection = "\n\nA · 【本地文件 · 本机计算】合成选段";
    const requestFile = "请将这两个时间窗的读数保存为 summary.md" + selection;
    const step = turn(requestFile);
    const write = exchange("w","write","synthetic-note");
    expect(await step()).toBe("[]");
    expect(await step(...write)).toContain("同一路径");
    const verified = await step(...write,...exchange("r","read","synthetic-note"));
    expect(verified).toContain("草稿");
    expect(verified).not.toContain("synthetic-note");
    expect(await step(...write,...exchange("r","read","different"))).toContain("尚未核对一致");
    expect(await step(...write,...exchange("r","read","",true))).toContain("尚未核对一致");
    expect(await step(...write,...exchange("r","read","synthetic-note",false,"other.md"))).toBe("[]");
    expect(await step(...exchange("w","write","failed",true))).toContain("尚未核对一致");
    for (const input of ["不需要写入选段笔记 summary.md","保存正式统计分析结果到 summary.md","请说说这次的读数","请保存读数至 ../summary.md"]) {
      expect(await turn(input+selection)(...write)).toBe("[]");
    }
  });

  it("does not remove review tools while a real independent review task is open", async () => {
    const dataRoot=await mkdtemp(join(tmpdir(),"review-scope-"));
    const release=Promise.withResolvers<void>();
    const principals: Parameters<typeof mockAgentFactory>[0][]=[];
    const manager=new SessionManager({dataRoot,persist:false,systemPluginEnv:{},agentFactory:async args=>{
      if(args.agentName==="principal") principals.push(args);
      const session=await mockAgentFactory(args);
      session.prompt=async()=>{await release.promise;};
      session.abort=async()=>{release.resolve();};
      return session;
    }});
    try{
      await materializeSkills(dataRoot);
      const session=await manager.createSession({});
      expect((await manager.sendMessage(session.id,request)).accepted).toBe(true);
      const pi=principals[0]!;
      expect((await pi.renderMethodReference?.(request,false))?.delivery).toBe("direct");
      const call=pi.systemTools.find(t=>t.name==="dispatch_task")!;
      const out=await call.execute({to:"auditor",content:"verify",review_text:"supplied synthetic draft",review_scopes:["methods"]});
      expect(out.isError).not.toBe(true);
      expect(manager.getSessionState(session.id).researchProgress?.review?.state).toBe("checking");
      expect((await pi.renderMethodReference?.(request,true))?.delivery).toBeUndefined();
      expect(pi.allowedToolNames).toContain("dispatch_task");
    }finally{
      release.resolve();
      await manager.shutdownAndSave();
      await rm(dataRoot,{recursive:true,force:true});
    }
  });
});
