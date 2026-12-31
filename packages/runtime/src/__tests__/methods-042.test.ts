import { describe, expect, it } from "vitest";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { ToolCallGuard } from "../tool-call-guard.js";
import { GraphOfTrace } from "../trace.js";
import { createSkillSearchTool, resolveMethodContext, type QueryResult } from "../tools/skill-search.js";

const root = resolveBundledSkillsDir()!;
function guardedSearch(skillAllowlist?: Set<string>) {
  const unused = async (): Promise<never> => { throw new Error("unexpected action"); };
  const tool = createSkillSearchTool({
    sessionId: "test", fromAgent: "principal", trace: new GraphOfTrace("test"),
    routerSkillsDir: root, skillAllowlist, dispatchTask: unused, completeTask: unused,
    dispatchTrace: unused, ensureAgent: unused, destroyAgent: unused, wakeAgent: unused, requestUserInput: unused,
  });
  const guarded = new ToolCallGuard().wrap(tool, "principal");
  return async (args: Record<string, string>) => (await guarded.execute(args)).content[0]!.text;
}
const search = guardedSearch();
const query = async (keywords: string) =>
  (JSON.parse(await search({ mode: "query", keywords })) as QueryResult).results;

describe("research decisions in the reviewed method catalogue", () => {
  it.each([
    ["脑电只有几秒噪声，要标整条坏道吗？", "sensor-noise"],
    ["Should a noisy MEG sensor be removed for one brief artifact?", "sensor-noise"],
    ["MRIQC 报告里一个 fMRI run 是离群点，是否要直接排除？", "mriqc-outlier"],
    ["Should one MRIQC outlier exclude a scan?", "mriqc-outlier"],
    ["尖峰分选后，不应期违规很少就能保留单元吗？", "spike-quality"],
    ["Can low ISI violations rule out missed spikes after spike sorting?", "spike-quality"],
    ["钙成像背景已经扣过一次，还要校正吗？", "suite2p-neuropil"],
    ["Should I subtract neuropil twice from this Suite2p trace?", "suite2p-neuropil"],
    ["CPM 先做特征选择再交叉验证会泄漏吗？", "cpm-leakage"],
    ["Can I select edges on all subjects before cross-validation in connectome prediction?", "cpm-leakage"],
  ])("routes %s and checks the source selected for the model", async (q, id) => {
    const [hit] = await query(q);
    const card = hit?.curated?.cards[0];
    expect(card?.id).toBe(id);
    const ask = q + (/\p{Script=Han}/u.test(q) ? " 请给依据。" : " Please cite the source.");
    const reference = await resolveMethodContext(root, ask);
    expect(reference?.text).toContain('card="' + id + '"');
    expect(card?.sources.map(s => s.url)).toContain(reference?.sourceUrl);
    expect(await resolveMethodContext(root, ask, new Set())).toBeUndefined();
  });

  it.each([
    "广告 CPM 价格预测中有泄漏吗？", "Can I perform feature selection before cross-validation?",
    "只看当前结果，MRIQC 出现离群点怎么办？", "不要查资料，Suite2p 该怎么扣背景？",
    "How do I remove noise from a video channel?", "Which outlier should I discard?",
  ])("does not attach a public card to %s", async q => {
    expect((await query(q)).some(hit => hit.curated)).toBe(false);
    expect(await resolveMethodContext(root, q + " Please cite the source.")).toBeUndefined();
  });

  it("rechecks the same keyword, named and browse requests after access changes", async () => {
    const id = "21_Electrophysiology/spikeinterface-skill";
    const scope = new Set([id]);
    const run = guardedSearch(scope);
    const args = { mode: "query", keywords: "SpikeInterface ISI violations" };
    const named = { mode: "query", skill_name: "spikeinterface-skill" };
    const browse = { mode: "browse", relative_path: id + "/SKILL.md" };
    expect(await run(args)).toContain("spike-quality");
    expect(await run(named)).toContain("Curated method references");
    expect(await run(browse)).toContain("Curated method references");
    scope.clear();
    expect(JSON.parse(await run(args)).results).toEqual([]);
    await expect(run(named)).rejects.toThrow();
    await expect(run(browse)).rejects.toThrow(/not available/);
    scope.add(id);
    expect(await run(args)).toContain("spike-quality");
  });

  it("still short-circuits consecutive tool failures for this session", async () => {
    const guard = new ToolCallGuard();
    const wrapped = guard.wrap({
      name: "skill_search", description: "test", parameters: {},
      execute: async () => ({ content: [{ type: "text", text: "failed" }], isError: true }),
    }, "principal");
    await wrapped.execute({ mode: "query", keywords: "x" });
    await wrapped.execute({ mode: "query", keywords: "y" });
    expect(guard.isCircuitOpen("principal", "skill_search")).toBe(true);
  });
});
