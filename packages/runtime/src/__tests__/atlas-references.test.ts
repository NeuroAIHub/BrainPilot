import { afterEach, describe, expect, it } from "vitest";
import { appendFile, cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { resolveMethodContext } from "../tools/skill-search.js";
import { atlasGuides } from "../tools/atlas-method-data.js";

const base = resolveBundledSkillsDir()!;
const behavior = "请给小鼠理毛逐帧识别短暂停顿间隔的方法依据。";
const name = "16_Animal_Behavior/deeplabcut";
const temp: string[] = [];
afterEach(async () => {
  for (const path of temp.splice(0)) await rm(path, { recursive: true, force: true });
});

describe("Scoped sources for the six synthetic studies", () => {
  it.each([
    ["split-by-person", "脑电解码换人验证需要按人划分吗？参考是什么？", "Give one citation for EEG cross-subject validation."],
    ["grooming-bouts", behavior, "Give a reference on mouse grooming bouts with short gaps."],
    ["choice-history", "请给我赢留输换预测下一次选择的依据。", "What source explains win-stay lose-shift?"],
    ["rank-rdm", "表征距离比较脑信号和模型层，请给参考。", "A reference for comparing brain and model RDMs?"],
    ["local-update", "赫布和 Oja 权重更新的出处？", "Can you cite a source on Oja's update?"],
    ["edge-removal", "删除脑网络连接后全局效率的计算依据？", "Cite a method for network efficiency in disconnected graphs."],
  ])("one visible evidence boundary and one source for %s", async (id, ...inputs) => {
    const card = atlasGuides.find(c => c.id === id)!;
    for (const input of inputs) {
      const result = await resolveMethodContext(base, input);
      expect(result?.text).toContain('card="' + id + '"');
      expect(result?.text).toContain(card.url);
      expect(result?.text).toContain(card.support[result?.zh ? 0 : 1]);
      expect(result?.text.match(/https:\/\//g)).toHaveLength(1);
      expect(result?.text.length).toBeLessThan(960);
      expect(result?.delivery).toBeUndefined();
      expect(await resolveMethodContext(base, input, new Set())).toBeUndefined();
      expect(await resolveMethodContext(base, input, new Set(["unrelated"]))).toBeUndefined();
    }
  });
  it.each([
    "把这句话翻译为英文：" + behavior, "不允许查资料。" + behavior,
    "小鼠理毛逐帧识别，别查任何参考。", "小鼠理毛缺了一帧", "只问事件数，不要检索参考。" + behavior,
    "ERP 财务报表上的 BOLD 字段用什么字体？请给排版参考。",
    "Is there a source for bold font formatting in an ERP system?",
    "请查跨被试 EEG 解码和 ERP 事件锁定方法的出处。",
    "参考文献的标题是什么？只要小鼠理毛逐帧识别的题录。",
    "Only give a DOI for the Oja weight update reference.",
    "Give sources for Hebbian learning updates and mouse grooming bouts.",
    "不要查小鼠理毛逐帧方法，只问哪天开会。",
    "所选出处 · 文献\n" + behavior,
    "Selected source · Example\nPlease cite a method for Oja updates.",
  ])("does not auto-attach to %s", async input => {
    expect(await resolveMethodContext(base, input)).toBeUndefined();
  });
  it("requires exactly the approved active edition and rejects symlinks", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-edition-"));
    temp.push(root);
    const path = join(root, name);
    const scope = new Set([name]);
    await cp(join(base, name), path, { recursive: true });
    expect((await resolveMethodContext(root, behavior, scope))?.name).toBe("deeplabcut");
    await mkdir(join(root, "additional"));
    await symlink(path, join(root, "additional/deeplabcut"), "dir");
    expect((await resolveMethodContext(root, behavior, scope))?.name).toBe("deeplabcut");
    await symlink(join(path,"SKILL.md"), join(path, "other"));
    expect(await resolveMethodContext(root, behavior, scope)).toBeUndefined();
    await rm(join(path,"other"));
    await appendFile(join(path,"SKILL.md"), "\ncustom");
    expect(await resolveMethodContext(root, behavior, scope)).toBeUndefined();
  });
  it("respects either explicitly allowed decoding category", async () => {
    for (const category of ["06_fMRI_Neuroimaging", "08_Computational_Neuroscience"]) {
      const result = await resolveMethodContext(base, "请给跨被试脑电解码的依据。",
        new Set([category + "/neural-decoding-analysis"]));
      expect(result?.text).toContain('card="split-by-person"');
    }
  });
});
