import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { materializeSkills } from "../src/materialize-skills.js";
import { resolveSessionSkillScope } from "../src/session-resources.js";
import { createSkillSearchTool } from "../src/tools/skill-search.js";
import { GraphOfTrace } from "../src/trace.js";

const name = "brain-atlas-guide";
const id = "13_Visualization/" + name;
const index = id + "/references/offline-index.json";
const web = fileURLToPath(new URL("../../web/src/components/shell/public-atlas/data/", import.meta.url));

describe("Brain Atlas publication lookup", () => {
  let root: string;
  let routerSkillsDir: string;
  let ordinary: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "bp-atlas-"));
    const result = await materializeSkills(root);
    routerSkillsDir = result.routerDest;
    ordinary = result.dest;
  });
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function tool(selected?: string[]) {
    const scope = selected && await resolveSessionSkillScope(ordinary, routerSkillsDir, selected);
    const unused = async (): Promise<never> => { throw new Error("Unexpected external action"); };
    return createSkillSearchTool({
      routerSkillsDir, skillAllowlist: scope?.routerIds, builtinTools: [],
      sessionId: "atlas", fromAgent: "principal", trace: new GraphOfTrace("atlas"),
      dispatchTask: unused, completeTask: unused, dispatchTrace: unused,
      ensureAgent: unused, destroyAgent: unused, wakeAgent: unused, requestUserInput: unused,
    });
  }

  it.each(["公开脑图", "脑图谱", "抑郁", "Brain Atlas", "NeuroVault"])(
    "finds the guide for %s without shell access", async keywords => {
      const search = await tool();
      const reply = await search.execute({ mode: "query", keywords });
      const first = JSON.parse(reply.content[0]!.text).results[0];
      expect(first.name).toBe(name);
      expect(first.relative_paths).toEqual([id]);
      expect(first.requires_tools).toBeUndefined();
      if (/\p{Script=Han}/u.test(keywords)) expect(first.description).toContain("公开脑图");
    },
  );

  it("loads a specialist guide only on demand, with browser and research limits", async () => {
    await expect(readFile(join(ordinary, id, "SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });
    const search = await tool([id]);
    const reply = await search.execute({ mode: "query", skill_name: name });
    const body = reply.content[0]!.text;
    for (const term of ["MedHub", "NIfTI-1", "MNI", "4D", "first volume", "own browser",
      "WebM", "GLB", "diagnosis", "treatment", index]) expect(body).toContain(term);
    expect(body).not.toContain("CAPABILITY-MISMATCH");
  });

  it("resolves the bundled index to exactly the viewable images and their sources", async () => {
    const search = await tool([id]);
    const reply = await search.execute({ mode: "browse", relative_path: index });
    const cards = JSON.parse(reply.content[0]!.text).maps;
    const webRecords = JSON.parse(await readFile(join(web, "catalog.json"), "utf8")).maps;
    const previews = webRecords.filter((row: { available: boolean }) => row.available);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.map((row: {id: string}) => row.id)).toEqual(previews.map((row: {id: string}) => row.id));
    for (const [i, card] of cards.entries()) {
      expect(previews[i]).toMatchObject(card);
      expect(card.doi).toMatch(/^10\.\d+\//);
      expect(card.sourceUrl).toBe("https://neurovault.org/images/" + card.id + "/");
      expect(card.url).toBe("https://cyoren.github.io/brain-atlas/?map=" + card.id);
    }
    expect(cards.find((row: {id: string}) => row.id === "787859").doi).toBe("10.1038/s41562-021-01161-1");
  });

  it("keeps HCP references without shipping either surface or claiming reuse", async () => {
    const search = await tool([id]);
    const reply = await search.execute({ mode: "browse", relative_path: index });
    const { maps, catalogueOnly } = JSON.parse(reply.content[0]!.text);
    expect(maps).toHaveLength(9);
    expect(maps.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining(["23670", "459291"]));
    expect(catalogueOnly).toHaveLength(2);
    const all = JSON.parse(await readFile(join(web, "catalog.json"), "utf8")).maps;
    for (const key of ["3190", "3142"]) {
      const item = catalogueOnly.find((m: { id: string }) => m.id === key);
      expect(item.available).toBe(false);
      expect(item.sourceUrl).toBe("https://neurovault.org/images/" + key + "/");
      expect(item.limitZh).toContain("接受数据使用条款");
      expect(item.termsUrl).toBe("https://www.neurovault.org/collections/457/");
      expect(new URL(item.usageUrl).hostname).toBe("www.humanconnectome.org");
      expect(item).not.toHaveProperty("values");
      expect(item).not.toHaveProperty("license");
      expect(all.find((m: { id: string }) => m.id === key)).toMatchObject({
        available: false, license: "", limit: item.limit, termsUrl: item.termsUrl, usageUrl: item.usageUrl,
      });
      await expect(readFile(join(web, "values", key + ".json"))).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("respects another selection for search, reading and reference browsing", async () => {
    for (const ids of [[], ["16_Animal_Behavior/deeplabcut"], ["13_Visualization/unknown"]]) {
      const search = await tool(ids);
      const reply = await search.execute({ mode: "query", keywords: "Brain Atlas" });
      expect(reply.content[0]!.text).not.toContain(name);
      await expect(search.execute({ mode: "query", skill_name: name })).rejects.toThrow(/not found/);
      await expect(search.execute({ mode: "browse", relative_path: index })).rejects.toThrow(/not available/);
    }
  });

  it("preserves edits on a subsequent materialization", async () => {
    const other = await mkdtemp(join(tmpdir(), "bp-atlas-user-"));
    try {
      const { routerDest } = await materializeSkills(other);
      const files = [join(routerDest, id, "SKILL.md"), join(routerDest, index)];
      for (const f of files) await writeFile(f, "local edit");
      expect((await materializeSkills(other)).routerCopied).toBe(0);
      for (const f of files) expect(await readFile(f, "utf8")).toBe("local edit");
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});
