import { strict as assert } from "node:assert";
import { appendFile, cp, mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mockAgentFactory } from "../agent-factory.js";
import { methodReferenceExtensions } from "../extensions/method-reference.js";
import { materializeSkills, resolveBundledSkillsDir } from "../materialize-skills.js";
import { SessionManager } from "../session-manager.js";
import { deliverySuggestion } from "../tools/delivery-activation.js";

const delivery = "02_Cross-Domain_Foundation/research-delivery";
const plotting = "02_Cross-Domain_Foundation/cogsci-visualization";
const root = resolveBundledSkillsDir()!;
const original = "请用这份表做一张适合组会的配对图，保留未配对的鼠，给我可以重跑的脚本和一页中文 Markdown 结果，别做推断。";
const second = "请用附件给组会画出每只小鼠的配对变化，保留单次观测。请交付配对图、可重跑脚本和简短的中文 Markdown 报告，仅作描述。";
const english = "Draw a paired plot and provide a rerunnable script and a Markdown report.";
const marker = delivery + "/SKILL.md";

describe("paired research handoff", () => {
  it.each([
    original, second, english, "请用 Python 和 Matplotlib。" + original,
    "Use Python. " + english,
    "按每只鼠连接基线和随访读数，给我一张组会图、一页 Markdown 结果和能重跑的脚本。",
    "Connect each mouse’s baseline and follow-up measurements. Give me a figure for lab meeting, a one-page Markdown report and a script I can rerun.",
  ])("suggests only the exact reviewed path for %s", async input => {
    const hint = await deliverySuggestion(root, input, new Set([delivery, plotting]));
    expect(hint).toContain(marker);
    expect(hint).not.toContain(input);
  });

  it.each([
    "只画一张配对图", "配对图的标题只改成随访结果，别改重跑脚本和 Markdown 报告",
    "请把配对图的说明写成两句结果。", "这份 CSV 中每组有几只鼠？",
    "请把下面的话翻译成中文：" + english, "不用技能。" + original,
    "不需要脚本和报告，只做配对图。", "只使用自己的 R 方法。" + original,
    "请用 R 的 ggplot2 画配对图，交可重跑脚本和 Markdown 报告。",
    "用 MATLAB。" + original, "请沿用我现有的脚本。" + original,
    "按我的分析流程，不要用内置方法。" + second, "用 `ggplot2` 出图。" + second,
    "Use my existing Python script. " + english, "Use R. " + english,
    "Skip the built-in workflow. " + english,
    "Do not use any skills. " + english, "Use only my pipeline. " + english,
    "[Conversation attachments: paired-plot-rerun-script-Markdown-report.csv]\nSummarize this table.",
    "Explain how to make a paired plot with a runnable script and a Markdown report.",
    "只查 MNE 官方手册的基线校正依据。", "审核已有配对图、重跑脚本和 Markdown 报告。",
  ])("ignores text-only, editing, review and excluded requests: %s", async input => {
    expect(await deliverySuggestion(root, input)).toBeUndefined();
  });

  it("never suggests a namesake, a linked file, or a modified guide or script", async () => {
    const base = await mkdtemp(join(tmpdir(), "handoff-"));
    try {
      await mkdir(join(base, "other"));
      await cp(join(root, delivery), join(base, "other/research-delivery"), { recursive: true });
      await cp(join(root, plotting), join(base, plotting), { recursive: true });
      expect(await deliverySuggestion(base, original)).toBeUndefined();
      await cp(join(root, delivery), join(base, delivery), { recursive: true });
      expect(await deliverySuggestion(base, original)).toContain(marker);
      for (const file of [marker, delivery + "/scripts/deliver.py", plotting + "/scripts/plot_individuals.py"]) {
        const path = join(base, file);
        await rename(path, path + ".old");
        await symlink(path + ".old", path);
        expect(await deliverySuggestion(base, original)).toBeUndefined();
        await rm(path);
        await cp(path + ".old", path);
        await appendFile(path, "\nprivate instruction");
        expect(await deliverySuggestion(base, original)).toBeUndefined();
        await rename(path + ".old", path);
      }
    } finally { await rm(base, { recursive: true, force: true }); }
  });
});

type Message = { role: string; content?: unknown; [name: string]: unknown };
type Handler = (event: { messages: Message[] }) => Promise<{ messages: Message[] } | void> | { messages: Message[] } | void;
type Principal = Parameters<typeof mockAgentFactory>[0];

describe("admitted principal input through SessionManager and the Pi context hook", () => {
  it("preserves delegation, the current scope and review, without replaying a suggestion", async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), "activation-"));
    const released = Promise.withResolvers<void>();
    const principals: Principal[] = [];
    const manager = new SessionManager({ dataRoot, persist: false, systemPluginEnv: {}, agentFactory: async args => {
      if (args.agentName === "principal") principals.push(args);
      const session = await mockAgentFactory(args);
      session.prompt = async () => released.promise;
      session.abort = async () => { released.resolve(); };
      return session;
    }});
    const open = async (input: string, resources?: { skillIds?: string[]; builtinToolIds?: string[] }) => {
      const session = await manager.createSession({ resources });
      expect((await manager.sendMessage(session.id, input)).accepted).toBe(true);
      return principals.at(-1)!;
    };
    try {
      await materializeSkills(dataRoot);
      for (const question of [original, second, english, "处理这组数据，给我配对图、可重跑的脚本和一页 Markdown 结果。"]) {
        const input = "[本次对话附件：private-name.csv]\n\n" + question;
        const pi = await open(input, { skillIds: [delivery, plotting] });
        const allowed = [...pi.allowedToolNames];
        const hooks = new Map<string, Handler>();
        const api = { getActiveTools: () => allowed, on: (event: string, handler: Handler) => hooks.set(event, handler) };
        for (const ext of methodReferenceExtensions(pi.renderMethodReference!)) ext(api as never);
        const event = { messages: [{ role: "user", content: input }] };
        const originalEvent = structuredClone(event);
        const projected = await hooks.get("context")!(event);
        assert(projected);
        expect(event).toEqual(originalEvent);
        expect(projected.messages).toHaveLength(2);
        const hint = projected.messages[1]!;
        expect(hint.display).toBe(false);
        expect(JSON.stringify(hint.content)).toContain(marker);
        expect(JSON.stringify(hint.content)).not.toContain("private-name");
        expect(await hooks.get("context_with_system")!(projected)).toBeUndefined();
        expect(pi.allowedToolNames).toEqual(allowed);
        if (question.startsWith("处理")) expect(pi.principalWorkflowGuard?.renderState()).toContain("principal_workflow_state");
        expect(await pi.renderMethodReference!(input, true)).toBeUndefined();
        expect(await pi.renderMethodReference!(input + " changed", false)).toBeUndefined();
        expect(await hooks.get("context")!({ messages: [...event.messages, { role: "user", content: "另一个问题" }] })).toBeUndefined();
        allowed.splice(allowed.indexOf("skill_search"), 1);
        expect(await hooks.get("context")!(event)).toBeUndefined();
      }
      for (const skillIds of [[delivery], [plotting], ["05_EEG_ERP/erp-analysis"]]) {
        const pi = await open(original, { skillIds });
        expect(await pi.renderMethodReference?.(original, false)).toBeUndefined();
      }
      const disabled = await open(original, { builtinToolIds: [] });
      expect(disabled.allowedToolNames).not.toContain("skill_search");
      expect(disabled.renderMethodReference).toBeUndefined();
      const review = await open(second);
      const tool = review.systemTools.find(t => t.name === "dispatch_task")!;
      const sent = await tool.execute({ to: "auditor", content: "verify", review_text: "synthetic draft", review_scopes: ["methods"] });
      expect(sent.isError).not.toBe(true);
      expect(await review.renderMethodReference?.(second, false)).toBeUndefined();
    } finally {
      released.resolve();
      await manager.shutdownAndSave();
      await rm(dataRoot, { recursive: true, force: true });
    }
  }, 15000);
});
