import { describe, expect, it, vi } from "vitest";
import { appendFile, cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeMethodReferenceExt } from "../extensions/method-reference.js";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { matchPublicMethod } from "../tools/curated-methods.js";
import { renderMethodReference } from "../tools/skill-search.js";

const base = resolveBundledSkillsDir()!;
const name = "brain-connectivity-modeler";
const first = "06_fMRI_Neuroimaging/" + name;
const second = "08_Computational_Neuroscience/" + name;
const matrix = "\n\n【本地文件 · 本机计算】矩阵第 4 行第 3 列，值为-0.38。已确认指标和分区可比，按名称对齐至另一份本地文件的第 4 行第 3 列，值为0.26。";
const input = "两个脑区的连接变强了吗？" + matrix;

describe("one-turn method evidence", () => {
  it("separates the public evidence from local measurements and sample values", async () => {
    const text = await renderMethodReference(base, input);
    expect(text).toContain('card="signed-weights"');
    expect(text).toContain("未联网核验");
    expect(text).toContain("不是用户请求");
    expect(text).toContain("选区摘要");
    expect(text).toContain("不查找或上传原文件");
    expect(text).toContain("不能证明显著性");
    expect(text).toContain("https://nilearn.github.io/");
    expect(text).not.toMatch(/-0\.38|0\.26|−0\.4|0\.1，|例如/);
    expect(text!.length).toBeLessThan(960);
  });

  it("uses only the current pair and never resolves a bare pronoun against history", async () => {
    expect(await matchPublicMethod("另一对呢？")).toBeUndefined();
    expect((await matchPublicMethod("另一对呢？" + matrix))?.name).toBe(name);
    expect(await matchPublicMethod("另一对呢？" + matrix.replace("-0.38", "缺失"))).toBeUndefined();
    expect(await matchPublicMethod("下一步做什么？" + matrix)).toBeUndefined();
  });

  it.each([
    ["两次任务的 BIDS 事件表不能共用的依据是什么？", "run-events", "bids-specification.readthedocs.io"],
    ["请给出事件表适用于哪些轮次的 BIDS 规范出处", "run-events", "bids-specification.readthedocs.io"],
    ["Which official example explains the BrainMass model?", "brainx-choice", "brainmass/getting_started/quickstart.html"],
    ["Cite the fMRIPrep report and outputs documentation.", "prep-report", "fmriprep.org"],
    ["请解释如何对齐刺激前后的脑电，有什么方法依据？", "erp-lock", "mne.tools"],
    ["哪篇论文讲头动对功能连接的影响？", "motion-fc", "nature.com"],
    ["Show a method reference for SEEG contact coordinates.", "contacts-mri", "bids-specification.readthedocs.io"],
  ])("chooses a single applicable source for %s", async (question, id, source) => {
    const ref = await renderMethodReference(base, question);
    expect(ref).toContain('card="' + id + '"');
    expect(ref).toContain(source);
    expect(ref?.match(/https:\/\//g)).toHaveLength(1);
    if (question.startsWith("Which")) expect(ref).toContain("Not a user request");
  });

  it.each([
    "你好", "只算差值。" + matrix,
    "只计算两张矩阵的变化量，不需要方法解释。" + matrix,
    "Only compute the difference, no method explanation." + matrix, "不要查任何资料。" + input,
    "Please do not use sources. Compare this connection." + matrix,
    "禁止检索。请凭记忆讲讲 BIDS 事件表规范。", "只凭你的已有知识，解释 BIDS 事件表适用规则。",
    "不许检索，请说说 BrainMass 的方法依据。", "不检索。BIDS 里事件表共用有何依据？",
    "Use only your own memory to explain the BIDS events rules.",
    "Based solely on what you already know, give me the BIDS source.",
    "No retrieval please. Which BIDS reference applies to events?",
    "Don’t look up any literature. Can I share a BIDS events file across runs?",
    "请翻译成英文：“请给出 BIDS 事件表的依据”", "“请给出 BIDS 事件表的出处”翻成英文",
    "Translate the following: cite the BIDS specification for events.",
    "Please cite the BIDS specification for events. Rewrite this in Chinese.",
    "Format the report heading in bold and cite the source.", "需要一个参考链接",
    "请检查版本 0.4.0 下的图谱说明", "给一个财务 ERP 采购系统的参考指南。",
  ])("declines to attach material for %s", async text => {
    expect(await matchPublicMethod(text)).toBeUndefined();
  });

  it.each(["SEEG", "ECoG", "连续信号", "脑磁信号"])("does not deduce a scalp ERP from units in %s", async modality => {
    expect(await matchPublicMethod("怎么比较刺激前后的差异？\n\n【本地文件 · 本机计算】" + modality + "第 3 通道，峰峰值 8 µV。")).toBeUndefined();
  });

  it("checks the authorized edition and excludes an edited sibling's notes", async () => {
    const root = await mkdtemp(join(tmpdir(), "reference-scope-"));
    try {
      for (const id of [first, second]) await cp(join(base, id), join(root, id), { recursive: true });
      await appendFile(join(root, first, "references", "method-implementation-guide.md"), "\nPersonal change");
      expect(await renderMethodReference(root, input, new Set([first]))).toBeUndefined();
      expect(await renderMethodReference(root, input, new Set([second]))).toContain('card="signed-weights"');
      expect(await renderMethodReference(root, input, new Set(["05_EEG_ERP/erp-analysis"]))).toBeUndefined();
      expect(await renderMethodReference(root, input, new Set())).toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("does not rewrite the original message, invoke a tool or reuse an older user input on tool results", async () => {
    type Api = Parameters<ReturnType<typeof makeMethodReferenceExt>>[0];
    let hook!: Parameters<Api["on"]>[1];
    const active = vi.fn(() => ["skill_search"]);
    const render = vi.fn(async () => "reference");
    makeMethodReferenceExt(render)({ getActiveTools: active, on: (_, handler) => { hook = handler; } });
    const user = { role: "user", content: [{ type: "text", text: input }] };
    const messages = [user];
    const result = await hook({ messages });
    expect(messages).toEqual([user]);
    expect(result?.messages[1]).toMatchObject({ role: "custom", display: false, content: [{ text: "reference" }] });
    expect(await hook({ messages: [user, { role: "toolResult" }] })).toBeUndefined();
    active.mockReturnValue([]);
    expect(await hook({ messages })).toBeUndefined();
    expect(render).toHaveBeenCalledTimes(1);
  });
});
