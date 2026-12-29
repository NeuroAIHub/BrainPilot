import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { withCoreCoordinationProtocols } from "../personas.js";
import { SessionManager } from "../session-manager.js";

describe("selection guidance at the actual agent boundary", () => {
  it.each(["default", "older override", "base", "router disabled"])("keeps the current selection and device attribution separate (%s)", async mode => {
    const root = await mkdtemp(join(tmpdir(), "bp-selection-"));
    const local = join(root, "bp_template", "agents", "principal");
    const stored = "# Lab prompt\nReport the measurement units.\n";
    if (mode === "older override") {
      await mkdir(local, { recursive: true });
      await writeFile(join(local, "prompt.md"), stored);
    }
    const captured: Parameters<typeof mockAgentFactory>[0][] = [];
    const manager = new SessionManager({
      dataRoot: root, persist: false, systemPluginEnv: {},
      toolToggles: mode === "router disabled" ? { skill_search: false } : {},
      agentFactory: async args => { captured.push(args); return mockAgentFactory(args); },
    });
    try {
      const session = await manager.createSession({ domainResources: mode === "base" ? "base" : "full" });
      await manager.ensureAgent(session.id, "principal");
      const { systemPrompt, systemTools } = captured[0]!;
      expect(systemPrompt).toContain("current selection summary");
      expect(systemPrompt).toMatch(/change in magnitude[\s\S]*absolute values/);
      expect(systemPrompt).toContain("conditions the\nuser has confirmed");
      expect(systemPrompt).toContain("available, permitted search tool");
      const normalized = systemPrompt.replace(/\s+/g, " ");
      expect(normalized).toContain("Without supporting metadata and uncertainty estimates");
      expect(normalized).toContain("signs and changes alone cannot establish excitation or inhibition");
      expect(normalized).toContain("statistical significance, stability or detectability");
      expect(normalized).toContain("Report units only when supplied.");
      expect(systemPrompt).toMatch(/Device confounding[\s\S]*only when assessing[\s\S]*group-by-device coverage/);
      expect(systemPrompt).not.toContain("fill all four slots");
      expect(systemTools.some(t => t.name === "skill_search")).toBe(!["base", "router disabled"].includes(mode));
      if (mode === "older override") {
        expect(systemPrompt).toContain("# Lab prompt");
        expect(await readFile(join(local, "prompt.md"), "utf8")).toBe(stored);
      }
    } finally {
      manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });
  it("does not add the analysis checklist to unrelated roles or replace a custom section", () => {
    for (const name of ["writer", "engineer", "librarian", "trace"]) {
      expect(withCoreCoordinationProtocols("Lab", name)).not.toContain("current selection summary");
    }
    const custom = "## Analysis design checks\nUse our own design notes.";
    const resolved = withCoreCoordinationProtocols(custom, "principal");
    expect(resolved).toContain(custom);
    expect(resolved).not.toContain("current selection summary");
  });
});
