import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { materializeSkills } from "../materialize-skills.js";
import { createSkillSearchTool } from "../tools/skill-search.js";
import { GraphOfTrace } from "../trace.js";

const id = "02_Cross-Domain_Foundation/research-delivery";
let root: string;
let base: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "research-delivery-"));
  const { dest, routerDest } = await materializeSkills(root);
  base = routerDest;
  await expect(readFile(join(dest, id, "SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });
});

afterAll(async () => { await rm(root, { recursive: true, force: true }); });

function search(skillAllowlist?: Set<string>, builtinTools = ["bash", "read", "write"]) {
  const unused = async (): Promise<never> => { throw new Error("unexpected action"); };
  const tool = createSkillSearchTool({
    sessionId: "synthetic", fromAgent: "principal", trace: new GraphOfTrace("synthetic"),
    routerSkillsDir: base, skillAllowlist, builtinTools, dispatchTask: unused, completeTask: unused,
    dispatchTrace: unused, ensureAgent: unused, destroyAgent: unused, wakeAgent: unused, requestUserInput: unused,
  });
  return async (args: Record<string, string>) => (await tool.execute(args)).content[0]!.text;
}

describe("research delivery through skill_search", () => {
  it.each([
    "研究成果交付", "长任务交接", "压缩后继续", "CSV, 可复现报告",
    "帮我做一份可复现的研究报告", "组会图、可重跑脚本和一页中文 Markdown 结果",
    "不要做显著性检验，帮我画配对图并给脚本和报告",
    "Can you give me a plot, report and runnable script?",
    "Plot with a runnable script and caption, without imputing missing values",
  ])("finds a workflow for %s", async keywords => {
    const data = JSON.parse(await search()({ mode: "query", keywords }));
    expect(data.results[0].relative_paths).toContain(id);
    expect(data.results[0].description).toMatch(/[\u4e00-\u9fff]/u.test(keywords) ? /重跑/ : /reproducible/);
  });

  it.each([
    ["paired plot", "cogsci-visualization"], ["figure caption", "markdown-report-writing"],
    ["图注", "markdown-report-writing"], ["配对图", "cogsci-visualization"],
    ["论文配图", "nature-figure"], ["fMRI design matrix", "fmri-glm-analysis-guide"],
  ])("keeps the specialist route for %s", async (keywords, name) => {
    const data = JSON.parse(await search()({ mode: "query", keywords }));
    expect(data.results[0].name).toBe(name);
  });

  it.each(["只给两句话，不要图和脚本", "Just two sentences, no figures or runnable script",
    "不需要可复现报告，只写图注", "weather tomorrow"])("does not offer the workflow for %s", async keywords => {
    const data = JSON.parse(await search()({ mode: "query", keywords }));
    expect(data.results.map((x: { name: string }) => x.name)).not.toContain("research-delivery");
  });

  it("exposes both reviewed scripts only within scope and flags missing execution tools", async () => {
    const script = { mode: "browse", relative_path: id + "/scripts/deliver.py" };
    const disabled = search(new Set());
    expect(JSON.parse(await disabled({ mode: "query", keywords: "research-delivery" })).results).toEqual([]);
    await expect(disabled({ mode: "query", skill_name: "research-delivery" })).rejects.toThrow();
    await expect(disabled(script)).rejects.toThrow();
    const restricted = search(new Set([id]), ["read"]);
    expect(await restricted({ mode: "query", skill_name: "research-delivery" })).toContain("CAPABILITY-MISMATCH");
    expect(await restricted(script)).toContain("PLOT_SHA256");
    const plot = { mode: "browse", relative_path: "02_Cross-Domain_Foundation/cogsci-visualization/scripts/plot_individuals.py" };
    await expect(restricted(plot)).rejects.toThrow();
    expect(await search()(plot)).toContain("def summarize(");
  });
});
