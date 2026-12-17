import { describe, expect, it } from "vitest";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSkillSearchTool } from "../tools/skill-search.js";
import type { ToolDeps } from "../tools/system-tools.js";

function fixture(routerSkillsDir: string) {
  const deps: Pick<ToolDeps, "routerSkillsDir" | "skillAllowlist"> = {
    routerSkillsDir, skillAllowlist: new Set(["selected/demo"]),
  };
  const tool = createSkillSearchTool(deps as ToolDeps);
  const validate = (args: unknown) => validateToolArguments(tool as never, {
    type: "toolCall", id: "tool", name: tool.name, arguments: args as Parameters<typeof validateToolArguments>[1]["arguments"],
  });
  return { tool, validate };
}

describe("skill_search pre-validation", () => {
  it("recovers only clear query shapes before Pi validation, without changing the original arguments or scope", async () => {
    const root = await mkdtemp(join(tmpdir(), "bp-query-"));
    try {
      for (const name of ["selected/demo", "private/other"]) {
        await mkdir(join(root, name), { recursive: true });
        await writeFile(join(root, name, "SKILL.md"), "---\ndescription: EEG preprocessing\n---\n" + name);
      }
      const { tool, validate } = fixture(root);
      const args = Object.freeze({ keywords: "EEG", topk: 2 });
      expect(() => validate(args)).toThrow(/mode/);
      const query = validate(tool.prepareArguments!(args));
      expect(query).toEqual({ ...args, mode: "query" });
      expect(args).not.toHaveProperty("mode");
      const response = JSON.stringify(await tool.execute(query));
      expect(response).toContain("demo");
      expect(response).not.toContain("other");
      expect(JSON.stringify(await tool.execute(validate(tool.prepareArguments!({ skill_name: "demo" }))))).toContain("selected/demo");
      await expect(tool.execute({ skill_name: "other" })).rejects.toThrow(/not found/);
      const explicit = { mode: "browse", relative_path: "." };
      expect(tool.prepareArguments!(explicit)).toBe(explicit);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([
    {}, { relative_path: "." }, { keywords: "EEG", relative_path: "" },
    { keywords: "EEG", skill_name: "demo" }, { keywords: " , " }, { keywords: ["EEG"] },
    { keywords: "EEG", topk: -1 }, { skill_name: "  " }, { mode: "bad", keywords: "EEG" },
    { keywords: "EEG", unexpected: true },
  ])("keeps incomplete and ambiguous inputs invalid (%#)", (args) => {
    const { tool, validate } = fixture(".");
    expect(tool.prepareArguments!(args)).toBe(args);
    expect(() => validate(tool.prepareArguments!(args))).toThrow(/mode/);
  });
});
