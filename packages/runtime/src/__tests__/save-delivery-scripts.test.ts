import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { SessionManager } from "../session-manager.js";
import { deliveryScripts } from "../tools/delivery-activation.js";

const delivery = "02_Cross-Domain_Foundation/research-delivery";
const plotting = "02_Cross-Domain_Foundation/cogsci-visualization";
const request = "请用附件给组会画出每只小鼠的配对变化，保留单次观测。请交付配对图、可重跑脚本和简短的中文 Markdown 报告，仅作描述。";
type Agent = Parameters<typeof mockAgentFactory>[0];
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const clear of cleanups.splice(0)) await clear(); });

async function fixture(maxToolResultTokens = 0) {
  const root = await mkdtemp(join(tmpdir(), "save-"));
  const pauses = new Set<() => void>();
  const captured = new Map<string, Agent>();
  const manager = new SessionManager({
    dataRoot: root, persist: false, maxToolResultTokens, systemPluginEnv: {},
    agentFactory: async args => {
      captured.set(args.sessionId + args.agentName, args);
      const f = await mockAgentFactory(args);
      const pause = Promise.withResolvers<void>();
      pauses.add(pause.resolve);
      f.prompt = async () => pause.promise;
      f.abort = async () => { pause.resolve(); };
      return f;
    },
  });
  cleanups.push(async () => {
    for (const release of pauses) release();
    await manager.shutdownAndSave();
    await rm(root, { recursive: true, force: true });
  });
  async function open(input = request, resources?: { skillIds?: string[]; builtinToolIds?: string[] }, base = false) {
    const session = await manager.createSession({ resources, domainResources: base ? "base" : "full" });
    expect((await manager.sendMessage(session.id, input)).accepted).toBe(true);
    const principal = captured.get(session.id + "principal")!;
    const tool = (name: string) => principal.systemTools.find(t => t.name === name);
    const hint = await principal.renderMethodReference?.(input, false);
    const save = (args: Record<string, unknown> = {}) => tool("save_delivery_scripts")!.execute(args);
    const browse = (path: string) => tool("skill_search")!.execute({ mode: "browse", relative_path: path });
    const readBoth = () => Promise.all(deliveryScripts.map(s => browse(s.relativePath)));
    return { id: session.id, principal, hint, tool, save, browse, readBoth, cwd: principal.cwd };
  }
  return { root, manager, captured, open };
}

describe("save_delivery_scripts via principal tools", () => {
  it("checks the current goal, actual reads, empty arguments and duplicate requests", async () => {
    const { open, root } = await fixture();
    const a = await open(request, { skillIds: [delivery, plotting] });
    expect(a.hint).toContain("save_delivery_scripts");
    expect(a.hint).not.toContain("write 各一次");
    await mkdir(join(a.cwd, "scripts"));
    const old = join(a.cwd, "scripts", "deliver.py");
    await writeFile(old, "personal draft");
    const before = await readdir(a.cwd);
    expect((await a.save()).isError).toBe(true);
    await a.browse(deliveryScripts[0]!.relativePath);
    expect((await a.save()).isError).toBe(true);
    await a.browse(deliveryScripts[1]!.relativePath);
    for (const args of [{ path: "outside" }, { command: "run" }, { content: "text" }]) {
      expect((await a.save(args)).isError).toBe(true);
    }
    expect(await readdir(a.cwd)).toEqual(before);
    const results = await Promise.all([a.save(), a.save(), a.save()]);
    const receipts = results.map(r => JSON.parse(r.content[0]!.text));
    expect(receipts.map(r => r.status).sort()).toEqual(["already_saved", "already_saved", "saved"]);
    expect(new Set(receipts.map(r => r.directory)).size).toBe(1);
    expect(JSON.stringify(receipts)).not.toContain(root);
    const { directory, files } = receipts[0];
    expect(directory).toMatch(/^delivery-scripts-[0-9a-f-]{36}$/);
    expect((await readdir(join(a.cwd, directory))).sort()).toEqual(["deliver.py", "plot_individuals.py"]);
    for (const [i, expected] of deliveryScripts.entries()) {
      const path = directory + "/" + expected.name;
      const data = await readFile(join(a.cwd, path));
      expect(createHash("sha256").update(data).digest("hex")).toBe(expected.sha256);
      expect(files[i]).toEqual({ path, bytes: data.length, sha256: expected.sha256 });
      if (process.platform !== "win32") expect((await lstat(join(a.cwd, path))).mode & 0o111).toBe(0);
    }
    expect(await readFile(old, "utf8")).toBe("personal draft");
    await appendFile(join(a.cwd, files[0].path), "# edited");
    const blocked = await a.save();
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0]!.text).not.toContain(root);
    expect(await readdir(a.cwd)).toHaveLength(before.length + 1);
  });

  it("never grants on an ordinary prompt or a no-file request", async () => {
    const { open } = await fixture();
    for (const prompt of ["只给两句话", "不要保存文件。" + request, "Do not write files. Draw a paired plot with a rerunnable script and a Markdown report."]) {
      const a = await open(prompt);
      expect(a.hint).toBeUndefined();
      await a.readBoth();
      expect((await a.save()).isError).toBe(true);
    }
  });

  it("does not register for experts, partial skill access, disabled tools or base mode", async () => {
    const { open, manager, captured } = await fixture();
    for (const resources of [{ skillIds: [delivery] }, { skillIds: [plotting] }, { builtinToolIds: [] }]) {
      expect((await open(request, resources)).tool("save_delivery_scripts")).toBeUndefined();
    }
    expect((await open(request, undefined, true)).tool("save_delivery_scripts")).toBeUndefined();
    const { id } = await open();
    for (const name of ["engineer", "writer", "auditor"]) {
      await manager.ensureAgent(id, name);
      expect(captured.get(id + name)!.allowedToolNames).not.toContain("save_delivery_scripts");
    }
  });

  it("does not transfer a read to a second session, a revoked tool, or an interrupted task", async () => {
    const { root, manager, open } = await fixture();
    const a = await open();
    const b = await open();
    await a.readBoth();
    expect((await b.save()).isError).toBe(true);
    await b.readBoth();
    await manager.interrupt(b.id);
    expect((await b.save()).isError).toBe(true);
    await writeFile(join(root, "bp_template/tool_toggles.json"), '{"skill_search":false}');
    expect((await a.save()).isError).toBe(true);
    expect((await readdir(a.cwd)).some(f => f.startsWith("delivery-scripts-"))).toBe(false);
  });

  it("does not count truncated tool text", async () => {
    const { open } = await fixture(100);
    const a = await open();
    await a.readBoth();
    expect((await a.save()).isError).toBe(true);
  });

  it("rejects changed sources and mismatched library paths", async () => {
    const { open, root } = await fixture();
    const a = await open();
    await a.browse(deliveryScripts[0]!.relativePath);
    await a.browse(deliveryScripts[1]!.relativePath.replace("/scripts/", "/./scripts/"));
    expect((await a.save()).isError).toBe(true);
    await a.readBoth();
    await appendFile(join(root, "bp_template/skills-router", deliveryScripts[0]!.relativePath), "# edited");
    expect((await a.save()).isError).toBe(true);
  });

  it.skipIf(process.platform === "win32")("rejects a linked session workspace or replacement root", async () => {
    const { root, open } = await fixture();
    const a = await open();
    await a.readBoth();
    const other = join(root, "unrelated");
    await mkdir(other);
    await rename(a.cwd, a.cwd + "-old");
    await symlink(other, a.cwd);
    expect((await a.save()).isError).toBe(true);
    expect(await readdir(other)).toEqual([]);
    await rm(a.cwd);
    await mkdir(a.cwd);
    expect((await a.save()).isError).toBe(true);
    expect(await readdir(a.cwd)).toEqual([]);
  });
});
