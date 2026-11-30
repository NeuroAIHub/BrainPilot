import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSkillCatalog } from "../src/skills.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function skill(root: string, library: "skills" | "skills-router", category: string, name: string, text: string) {
  const dir = join(root, "bp_template", library, category, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), text, "utf8");
}

describe("listSkillCatalog", () => {
  it("lists built-in and marketplace skills with source labels", async () => {
    const root = await mkdtemp(join(tmpdir(), "bp-skills-catalog-"));
    roots.push(root);
    await skill(root, "skills", "01_Meta-Skills", "paper-to-skill",
      "---\nname: paper-to-skill\ndescription: Turn a paper into a skill.\n---\n");
    await skill(root, "skills-router", "99_Marketplace_org.example", "eeg",
      "---\ndescription: >\n  EEG pipeline\n  and QC.\n---\n");
    const entries = await listSkillCatalog(root);
    expect(entries.map((entry) => entry.id)).toEqual([
      "01_Meta-Skills/paper-to-skill",
      "99_Marketplace_org.example/eeg",
    ]);
    expect(entries[0]).toMatchObject({ source: "builtin", description: "Turn a paper into a skill." });
    expect(entries[1]).toMatchObject({ source: "installed", description: "EEG pipeline and QC." });
  });
});
