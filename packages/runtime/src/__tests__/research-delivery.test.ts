import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";

describe("research delivery instructions at the agent factory boundary", () => {
  it.each(["builtin", "existing"])("reaches each working role with %s personas", async (source) => {
    const root = await mkdtemp(join(tmpdir(), "bp-research-delivery-"));
    const inputs = new Map<string, Parameters<typeof mockAgentFactory>[0]>();
    const manager = new SessionManager({
      dataRoot: root,
      persist: false,
      systemPluginEnv: {},
      agentFactory: async (params) => {
        inputs.set(params.agentName, params);
        return mockAgentFactory(params);
      },
    });
    try {
      const session = await manager.createSession();
      for (const name of ["principal", "experimentalist", "engineer", "librarian", "writer", "auditor"]) {
        const path = join(root, "bp_template", "agents", name);
        if (source === "existing") {
          await mkdir(path, { recursive: true });
          await writeFile(join(path, "prompt.md"), [
            "# Existing research group",
            "If an audit is warranted, say in that same delivery",
            "   that you will ask the audit agent to check citations, then dispatch it.",
          ].join("\n"));
        }
        await manager.ensureAgent(session.id, name);
        const prompt = inputs.get(name)!.systemPrompt;
        if (source === "existing") expect(prompt).toContain("# Existing research group");
        expect(prompt.match(/^## Research delivery checks$/gm), name).toHaveLength(1);
        expect(prompt).toContain("rerun the final saved script");
        expect(prompt).toContain("successful write to that exact path");
        expect(prompt).toContain("revision and review status under the title");
        expect(prompt).toContain("cannot authenticate a citation");
        expect(prompt).not.toContain("ask the audit agent to check citations");
        expect(prompt).toContain("figure labels and review reports");
        expect(prompt).toContain("Do not invent visits, conditions or assignment");
        expect(prompt).toMatch(/confidence interval spanning zero\s+does not establish the null hypothesis or equivalence/);
        if (["principal", "experimentalist"].includes(name)) {
          expect(prompt).toContain("descriptive arithmetic");
          expect(prompt).toContain("Fixed order confounds instrument");
          expect(prompt).toContain("summing original counts");
          expect(prompt).toContain("Device bias may differ by group");
          expect(prompt).toContain("level versus change");
          expect(prompt).toContain("reported group-by-device coverage");
          expect(prompt).toContain("Distinguish observed from proposed overlap");
          expect(prompt).toMatch(/paired measurements\s+and whom they represent/);
        }
      }
      const pi = inputs.get("principal")!;
      const reviewer = inputs.get("auditor")!;
      expect(pi.systemPrompt).toContain("For design-only requests");
      expect(pi.systemPrompt).toContain("A first handoff is a preview");
      expect(reviewer.systemPrompt).toContain("Never PASS based on disclosure alone");
      expect(reviewer.systemPrompt).toContain("Report: inline");
      const skill = (name: string) => reviewer.skillPaths!.find((path) => path.endsWith(name))!;
      const feedback = join(skill("audit-feedback-loop"), "references");
      expect(await readFile(join(feedback, "revision-loop.md"), "utf8")).toContain("narrowed revision");
      expect(await readFile(join(feedback, "audit-response-template.md"), "utf8")).toContain("Report: inline");
      expect(await readFile(join(skill("audit-evidence"), "SKILL.md"), "utf8")).toContain("interrupted search");
      expect(await readFile(join(skill("audit-code-artifact"), "SKILL.md"), "utf8")).toContain("inline workaround");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
