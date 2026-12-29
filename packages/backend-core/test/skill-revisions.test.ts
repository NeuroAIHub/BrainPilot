import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm, symlink, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getBundledSkillRevision } from "@brainpilot/protocol";
import { materializeSkills } from "@brainpilot/runtime";
import { listSkillCatalog } from "../src/skills.js";

const roots: string[] = [];
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const id = "08_Computational_Neuroscience/brain-connectivity-modeler";
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "bp-view-"));
  roots.push(root);
  const { routerDest } = await materializeSkills(root);
  return { root, routerDest, dir: join(routerDest, id) };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("verified metadata in the session picker", () => {
  it("matches all reviewed definitions, localizations and supporting files to the wire manifest", async () => {
    const { root, routerDest } = await setup();
    const items = await listSkillCatalog(root);
    const verified = items.filter(item => getBundledSkillRevision(item.id));
    expect(verified).toHaveLength(10);
    expect(items.filter(item => item.contentHash)).toHaveLength(4);
    for (const item of verified) {
      const revision = getBundledSkillRevision(item.id)!;
      const dir = join(routerDest, item.id);
      const content = await readFile(join(dir, "SKILL.md"));
      const files = ["SKILL.md", ...(await readdir(join(dir, "references"))).map(f => "references/" + f)].sort();
      const pairs = await Promise.all(files.map(async f => [f, sha(await readFile(join(dir, f)))]));
      expect(revision.files).toEqual(files);
      expect(revision.definitionHash).toBe(sha(content));
      expect(revision.currentHash).toBe(sha(JSON.stringify(pairs)));
      expect(item.description).toBe(revision.description);
      expect(item.descriptionZh).toBe(revision.descriptionZh);
      expect(item.aliases).toEqual(revision.aliases);
      expect(item.version).toBe(revision.version);
      if (item.contentHash) {
        expect(item.contentHash).toBe(revision.currentHash);
        expect(item.definitionHash).toBe(sha(content));
      }
    }
  });

  it.each(["added", "modified", "linked", "removed"])("keeps the local ID separate for a %s supporting file", async change => {
    const { dir, root } = await setup();
    const ref = join(dir, "references", "method-implementation-guide.md");
    if (change === "added") await writeFile(join(dir, "notes.txt"), "personal");
    if (change === "modified") await writeFile(ref, "my notes");
    if (change === "removed" || change === "linked") await rm(ref);
    if (change === "linked") await symlink(join(dir, "SKILL.md"), ref);
    const pair = (await listSkillCatalog(root)).filter(x => x.name === "brain-connectivity-modeler");
    expect(pair).toHaveLength(2);
    expect(pair.find(x => x.id === id)?.contentHash).toBeUndefined();
    expect(pair.find(x => x.id !== id)?.contentHash).toBeTruthy();
  });
});
