import { describe, expect, it } from "vitest";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { searchSkills, type QueryResult } from "../tools/skill-search.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function results(keywords: string, ids?: string[]) {
  const root = resolveBundledSkillsDir();
  if (!root) throw new Error("Missing packaged skill library");
  const raw = await searchSkills(root, { mode: "query", keywords }, { allowedSkillIds: ids && new Set(ids) });
  return (JSON.parse(raw) as QueryResult).results;
}

describe("method search with the shipped skill definitions", () => {
  it.each([
    ["左海马和杏仁核的相关性如何比较？", "brain-connectivity-modeler"],
    ["What changed between these connectivity matrices?", "brain-connectivity-modeler"],
    ["How do I build a design matrix for fMRI?", "fmri-glm-analysis-guide"],
    ["别按脑连接解释，我要查看任务设计矩阵。", "fmri-glm-analysis-guide"],
    ["请检查 GLM 设计矩阵，不想分析连接矩阵。", "fmri-glm-analysis-guide"],
    ["Forget the connectivity matrix. Check my task design matrix.", "fmri-glm-analysis-guide"],
    ["Not the design matrix but brain connectivity matrices", "brain-connectivity-modeler"],
    ["我想看脑连接，而不是任务的设计矩阵", "brain-connectivity-modeler"],
    ["两个零点分别怎么对齐脑电？", "erp-analysis"],
    ["我在 Cz 通道记录了刺激，如何比较前后半秒？", "erp-analysis"],
    ["任务态功能像和事件表对应不上怎么办？", "fmri-glm-analysis-guide"],
    ["我该如何检查 fMRIPrep 的头动报告？", "fmriprep"],
    ["How can I convert DICOM to NIfTI?", "fmri-preprocessing-pipeline-guide"],
    ["怎样比较事件前后的脑电？", "erp-analysis"],
    ["How should I baseline correct event-related potentials?", "erp-analysis"],
    ["刺激前后的脑磁图信号有变化吗？", "mne-python-guide"],
    ["Which MEG channels are usable before and after a stimulus?", "mne-python-guide"],
    ["刺激前后的脑电功率怎么比？", "mne-python-guide"],
    ["How to compare EEG spectral power before and after a stimulus?", "mne-python-guide"],
    ["脑电，事件相关电位", "erp-analysis"],
  ])("ranks the relevant method first for %s", async (question, expected) => {
    const [hit] = await results(question);
    expect(hit?.name).toBe(expected);
    expect(hit?.matched_fields.length).toBeGreaterThan(0);
  });

  it.each([
    "对比刺激前后的行为反应时间", "刺激前后钙成像的响应是什么？",
    "Compare spike rates before and after a button press", "如何做反应时条件对比？",
    "如何解读声音数据的预处理报告？", "任务态瞳孔信号怎么分析？",
    "How do I view slices from a NIfTI image?", "我只想打开一个 NIfTI 切片",
    "静息态 fMRI 能直接套用任务态 GLM 吗？", "ERP系统", "咖啡机应该怎样清洗？",
    "Does my financial ERP export payment events?", "Is the matrix a design matrix or a connectivity matrix?",
    "用 0.4.0 旧版连接矩阵说明核对两张表",
  ])("does not infer a method from ambiguous context in %s", async (question) => {
    expect(await results(question)).toEqual([]);
  });

  it("keeps the resting-state and task routes separate", async () => {
    const hits = await results("静息态 fMRI 预处理需要事件表吗？");
    expect(hits[0]?.name).toBe("fmriprep");
    expect(hits.some(x => x.name.includes("glm"))).toBe(false);
  });

  it("shows a single language and respects a saved second-category selection", async () => {
    const id = "08_Computational_Neuroscience/brain-connectivity-modeler";
    const [zh] = await results("连接矩阵", [id]);
    const [en] = await results("connectivity matrix", [id]);
    expect(zh?.relative_paths).toEqual([id]);
    expect(zh?.description).toContain("连接矩阵");
    expect(en?.description).toMatch(/connectivity/i);
    expect(en?.description).not.toContain("连接矩阵");
    expect(await results("比较两个脑区的连接", [])).toEqual([]);
  });

  it("never borrows a disabled same-name entry's alias, body or prerequisites", async () => {
    const root = await mkdtemp(join(tmpdir(), "scoped-method-"));
    try {
      for (const cat of ["06", "08"]) {
        const dir = join(root, cat, "same");
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, "SKILL.md"), [
          "---", "name: same", "description: " + cat + " selected", "aliases: [term" + cat + "]",
          "---", cat === "06" ? "Run uv run scripts/other.py" : "selected instruction",
        ].join("\n"));
      }
      const scope = { allowedSkillIds: new Set(["08/same"]), builtinTools: ["read"] };
      const disabled = await searchSkills(root, { mode: "query", keywords: "term06" }, scope);
      expect(JSON.parse(disabled).results).toEqual([]);
      const selected = await searchSkills(root, { mode: "query", keywords: "term08" }, scope);
      expect(JSON.parse(selected).results[0]).toMatchObject({ description: "08 selected", relative_paths: ["08/same"] });
      expect(selected).not.toContain("CAPABILITY-MISMATCH");
      expect(await searchSkills(root, { mode: "query", skill_name: "same" }, scope)).toContain("selected instruction");
      await expect(searchSkills(root, { mode: "browse", relative_path: "06/same/SKILL.md" }, scope)).rejects.toThrow(/not available/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
