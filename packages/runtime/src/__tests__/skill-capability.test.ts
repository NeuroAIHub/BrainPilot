import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  searchSkills,
  skillCapabilityNotice,
  skillRequiredTools,
} from "../tools/skill-search.js";

async function routerWithSkill(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bp-skill-cap-"));
  const dir = join(root, "literature", "europe-pmc");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), [
    "---",
    "name: europe-pmc",
    "description: Search Europe PMC for biomedical literature",
    "---",
    "Run the bundled script:",
    "",
    "```bash",
    "uv run scripts/search.py --query theta",
    "```",
  ].join("\n"), "utf8");
  return root;
}

describe("skill capability matching", () => {
  it("detects shell prerequisites in a skill body", () => {
    expect(skillRequiredTools("uv run scripts/search.py")).toEqual(["bash"]);
    expect(skillRequiredTools("```bash\npython scripts/x.py\n```")).toEqual(["bash"]);
    expect(skillRequiredTools("Read the abstract and summarize it.")).toEqual([]);
  });

  it("tells an agent without bash that it cannot execute the skill, and where to go instead", async () => {
    const base = await routerWithSkill();
    const body = await searchSkills(base, { mode: "query", skill_name: "europe-pmc" }, {
      builtinTools: ["read", "write", "grep", "find", "glob"],
    });
    expect(body).toContain("[CAPABILITY-MISMATCH]");
    expect(body).toContain("do not have the tool(s) this skill requires: bash");
    expect(body).toContain("must not search the filesystem for its scripts");
    expect(body).toContain("engineer with bash");
    expect(body).not.toContain("find / -name search.py");
  });

  it("annotates keyword results with unavailable skills before loading them", async () => {
    const base = await routerWithSkill();
    const json = await searchSkills(base, { mode: "query", keywords: "europe" }, {
      builtinTools: ["read", "write"],
    });
    const parsed = JSON.parse(json) as {
      results: Array<{ name: string; unavailable?: boolean; requires_tools?: string[]; capability_notice?: string }>;
    };
    const hit = parsed.results.find((item) => item.name === "europe-pmc")!;
    expect(hit.requires_tools).toEqual(["bash"]);
    expect(hit.unavailable).toBe(true);
    expect(hit.capability_notice).toContain("CAPABILITY-MISMATCH");
  });

  it("does not warn when the agent really has bash", async () => {
    const base = await routerWithSkill();
    const body = await searchSkills(base, { mode: "query", skill_name: "europe-pmc" }, {
      builtinTools: ["read", "write", "bash"],
    });
    expect(body).not.toContain("CAPABILITY-MISMATCH");
    expect(skillCapabilityNotice(["bash"], ["bash"])).toBeUndefined();
  });
});
