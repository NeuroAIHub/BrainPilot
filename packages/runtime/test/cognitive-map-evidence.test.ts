import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { materializeSkills } from "../src/materialize-skills.js";
import { resolveSessionSkillScope } from "../src/session-resources.js";
import { createSkillSearchTool } from "../src/tools/skill-search.js";
import type { ToolDeps } from "../src/tools/system-tools.js";

const name = "cognitive-map-evidence";
const key = "13_Visualization/" + name;
const reference = key + "/references/offline-index.json";
const web = fileURLToPath(new URL("../../web/src/components/shell/public-atlas/data/expanded", import.meta.url));

describe("cognitive maps in the optional skill library", () => {
  let root: string;
  let bundle: Awaited<ReturnType<typeof materializeSkills>>;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "bp-maps-"));
    bundle = await materializeSkills(root);
  });
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  async function search(selected?: string[]) {
    const scope = selected && await resolveSessionSkillScope(bundle.dest, bundle.routerDest, selected);
    const deps: Pick<ToolDeps, "routerSkillsDir" | "skillAllowlist" | "builtinTools"> = {
      routerSkillsDir: bundle.routerDest, skillAllowlist: scope?.routerIds, builtinTools: [],
    };
    return createSkillSearchTool(deps as ToolDeps);
  }

  it.each(["工作记忆负荷", "任务对比", "Neurosynth", "功能分区", "50291", "790833", "42332", "42333", "869461", "869463", "65133", "ALE meta-analysis"])(
    "finds the new reference for %s", async keywords => {
      const res = await (await search()).execute({ mode: "query", keywords });
      const first = JSON.parse(res.content[0]!.text).results[0];
      expect(first.name).toBe(name);
      expect(first.requires_tools).toBeUndefined();
    },
  );

  it("keeps Brain Atlas first for the legacy guide", async () => {
    const res = await (await search()).execute({ mode: "query", keywords: "Brain Atlas" });
    expect(JSON.parse(res.content[0]!.text).results[0].name).toBe("brain-atlas-guide");
  });

  it("only supplies the guide and its evidence when in scope", async () => {
    const params = { mode: "browse", relative_path: reference };
    const allowed = await search([key]);
    expect((await allowed.execute({ mode: "query", skill_name: name })).content[0]!.text).toContain(reference);
    const response = JSON.parse((await allowed.execute(params)).content[0]!.text);
    const catalog = JSON.parse(await readFile(join(web, "catalog.json"), "utf8"));
    expect(response.existingNeurosynthTerms).toEqual(catalog.terms);
    expect(response.records).toHaveLength(catalog.maps.length);
    for (const [i, row] of response.records.entries()) {
      expect(catalog.maps[i]).toMatchObject(row);
      expect(row).not.toHaveProperty("values");
    }
    const restricted = await search(["13_Visualization/brain-atlas-guide"]);
    await expect(restricted.execute(params)).rejects.toThrow(/not available/);
    await expect(restricted.execute({ mode: "query", skill_name: name })).rejects.toThrow(/not found/);
  });

  it("keeps missing vertices separate from measured zero and avoids loading unverified comparisons", async () => {
    const catalog = JSON.parse(await readFile(join(web, "catalog.json"), "utf8"));
    const visible: string[] = [];
    for (const row of catalog.maps) {
      const file = join(web, "values", row.id + ".json");
      if (!row.available) {
        await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
        continue;
      }
      visible.push(row.id);
      const {values, min, max} = JSON.parse(await readFile(file, "utf8"));
      expect(values).toHaveLength(20484);
      const finite = values.filter(Number.isFinite);
      expect(finite).toHaveLength(row.validCount);
      expect(values.filter((x: unknown) => x === null)).toHaveLength(row.missingCount);
      expect(row.missingCount).toBeGreaterThan(0);
      expect([Math.min(...finite), Math.max(...finite)]).toEqual([min, max]);
      if (row.id === "65133") {
        expect(row.kind).toBe("meta");
        expect(min).toBe(0);
        expect(finite).toContain(0);
      } else expect(min).toBeLessThan(0);
      if (row.id === "790833") expect(row.doi).toBe("");
    }
    expect(visible.sort()).toEqual(["42332", "42333", "50291", "65133", "790833", "869461", "869463"]);
  });
});
