import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { findMethodCards, loadCuratedMethods } from "../tools/curated-methods.js";
import { searchSkills, type QueryResult } from "../tools/skill-search.js";

const base = resolveBundledSkillsDir()!;
const name = "brain-connectivity-modeler";
const first = "06_fMRI_Neuroimaging/" + name;
const second = "08_Computational_Neuroscience/" + name;

async function query(keywords: string, allowed?: string[], root = base) {
  const text = await searchSkills(root, { mode: "query", keywords }, {
    allowedSkillIds: allowed && new Set(allowed),
  });
  return (JSON.parse(text) as QueryResult).results;
}

describe("public method references through skill_search", () => {
  it.each([
    ["这两张连接矩阵的边权有正负，如何比较绝对值？", "signed-weights"],
    ["Do these brain regions use the same atlas and node labels?", "atlas-order"],
    ["头动如何影响功能连接估计？", "motion-fc"],
    ["怎么对齐刺激前后的脑电？", "erp-lock"],
    ["How do I read the fMRIPrep report?", "prep-report"],
    ["任务态功能像和事件表如何对应？", "run-events"],
    ["How do I locate SEEG contacts on MRI?", "contacts-mri"],
    ["Brain Mass 的 Quickstart 怎么看？", "brainx-choice"],
    ["Evoked responses", "erp-lock"],
    ["region_ids_", "atlas-order"],
    ["DOI: 10.1038/s41596-018-0065-y.", "motion-fc"],
  ])("returns a bounded reference for %s", async (q, expected) => {
    const [entry] = await query(q);
    const card = entry?.curated?.cards.find(c => c.id === expected);
    expect(card?.sources[0]?.url).toMatch(/^https:\/\//);
    expect(card?.sources[0]?.support).toBeTruthy();
    expect(card?.limits).toBeTruthy();
  });

  describe("finds every reviewed card by its title and cited work", async () => {
    // Share the expected records. Each real query still reads the skill directory
    // and checks current scope. Keep the default timeout for every card.
    const snapshot = await loadCuratedMethods();
    it("has a nonempty set of reviewed cards", () => {
      expect(snapshot?.cards.length).toBeGreaterThan(0);
    });
    it.each(snapshot?.cards ?? [])("finds $id", async card => {
      for (const text of [card.title.zh, card.title.en, ...card.sources.map(s => s.title)]) {
        expect(findMethodCards(snapshot, text).map(hit => hit.card.id)).toContain(card.id);
        const hits = await query(text);
        expect(hits.flatMap(x => x.curated?.cards.map(c => c.id) ?? [])).toContain(card.id);
      }
    });
  });

  it("does not recommend an unrelated, excluded, pinned or out-of-scope method", async () => {
    for (const q of ["Which report should I file?", "我只想打开 NIfTI 切片", "财务 ERP 系统", "旧版 BrainMass 使用说明"]) {
      expect((await query(q)).some(x => x.curated)).toBe(false);
    }
    expect((await query("不要看 BrainMass，检查 fMRI 设计矩阵")).some(x => x.name === name)).toBe(false);
    expect(await query("BrainMass", [])).toEqual([]);
    expect(await query("BrainMass", ["05_EEG_ERP/erp-analysis"])).toEqual([]);
    expect((await query("BrainMass", [second]))[0]?.relative_paths).toEqual([second]);
  });

  it("distinguishes typography from the BOLD signal and keeps source scope narrow", async () => {
    for (const q of ["Make the report heading bold", "How can I use bold text in my report?", "字体排版里的 bold 怎么用？"]) {
      expect(await query(q)).toEqual([]);
    }
    expect((await query("BOLD")).some(r => r.name === "fmriprep")).toBe(true);
    expect((await query("BOLD fMRI preprocessing report"))[0]?.name).toBe("fmriprep");
    expect(await query("BOLD", [second])).toEqual([]);
    expect((await query("头动", ["06_fMRI_Neuroimaging/fmri-preprocessing-pipeline-guide"]))[0]?.curated?.cards[0]?.id).toBe("motion-fc");
  });

  it("keeps distinct editions separate, including when only a supporting file changed", async () => {
    const root = await mkdtemp(join(tmpdir(), "editions-"));
    try {
      for (const id of [first, second]) await cp(join(base, id), join(root, id), { recursive: true });
      await writeFile(join(root, first, "references", "method-implementation-guide.md"), "private note");
      const matches = await query("连接矩阵", undefined, root);
      expect(matches.map(r => r.relative_paths)).toEqual(expect.arrayContaining([[first], [second]]));
      expect(matches.find(x => x.relative_paths.includes(first))?.curated).toBeUndefined();
      expect(matches.find(x => x.relative_paths.includes(second))?.curated).toBeDefined();
      await expect(searchSkills(root, { mode: "query", skill_name: name })).rejects.toThrow(/editions/);
      const restricted = { allowedSkillIds: new Set([second]) };
      const text = await searchSkills(root, { mode: "query", skill_name: name }, restricted);
      expect(text).toContain("Curated method references");
      expect(text).toContain("official-docs");
      expect(text).toContain("https://nilearn.github.io/");
      expect(text).toBe(await searchSkills(root, { mode: "browse", relative_path: second + "/SKILL.md" }, restricted));
      const privateBody = await searchSkills(root, { mode: "browse", relative_path: first + "/SKILL.md" });
      expect(privateBody).toBe(await readFile(join(root, first, "SKILL.md"), "utf8"));
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("reads a single coherent revision after same-size replacements and rejects invalid inputs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "method-packs-"));
    const file = join(dir, "notes.json");
    const replace = async (content: string) => {
      await writeFile(file + ".new", content);
      await utimes(file + ".new", 100, 100);
      await rename(file + ".new", file);
    };
    try {
      const src = await loadCuratedMethods();
      expect(await loadCuratedMethods(file)).toBeNull();
      for (const version of ["local-a", "local-b", "local-a"]) {
        await replace(JSON.stringify({ ...src, version }));
        expect((await loadCuratedMethods(file))?.version).toBe(version);
      }
      for (const data of ["{", "x".repeat(300000), JSON.stringify({ ...src, schemaVersion: 9 }),
        JSON.stringify({ ...src, cards: [src!.cards[0], src!.cards[0]] }),
        JSON.stringify(src).replace("https://", "file://")]) {
        await replace(data);
        expect(await loadCuratedMethods(file)).toBeNull();
      }
      await mkdir(join(dir, "not-a-file"));
      expect(await loadCuratedMethods(join(dir, "not-a-file"))).toBeNull();
      await symlink(join(base, "curated-methods.json"), file + ".link");
      expect(await loadCuratedMethods(file + ".link")).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
