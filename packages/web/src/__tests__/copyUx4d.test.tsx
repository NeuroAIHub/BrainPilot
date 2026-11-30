import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { messages } from "../i18n/messages";
import { OnboardingCard } from "../components/chat/OnboardingCard";
import { isUntitledSessionTitle, displaySessionTitle } from "../components/shell/sessionDisplay";

const zh = messages["zh-CN"];
const en = messages["en-US"];

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

describe("copy-ux 4d — zh/en catalogue integrity", () => {
  it("defines exactly the same keys in zh-CN and en-US", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });
});

describe("copy-ux 4d — one user-facing term per concept", () => {
  const zhValues = Object.entries(zh);
  const enValues = Object.entries(en);
  // 2026-11-30 operator copy explicitly requires this tooltip to name the
  // sandbox; every other string still uses the product term 「工作环境」.
  const OPERATOR_SANDBOX_LABEL_KEY = "chat.link.sandboxLocal";

  it("never says 沙盒 / 沙箱 / Sandbox in Chinese copy", () => {
    const offenders = zhValues.filter(([key, value]) =>
      key !== OPERATOR_SANDBOX_LABEL_KEY && /沙盒|沙箱|Sandbox/.test(value));
    expect(offenders).toEqual([]);
  });

  it("never says Sandbox in English copy", () => {
    const offenders = enValues.filter(([key, value]) =>
      key !== OPERATOR_SANDBOX_LABEL_KEY && /\bSandbox\b/i.test(value));
    expect(offenders).toEqual([]);
  });

  it("never says Agent in Chinese copy (统一为「智能体」)", () => {
    const offenders = zhValues.filter(([, value]) => /\bAgent\b/.test(value));
    expect(offenders).toEqual([]);
  });

  it("no longer exposes the removed engineering phrases", () => {
    const banned = [
      "等待注入",
      ".attachments/",
      "容器热更新失败",
      "无法解析 SSE 事件",
      "钩子（系统诊断事件）",
      "无 MCP 工具",
      "宿主进程",
    ];
    for (const phrase of banned) {
      const offenders = zhValues.filter(([, value]) => value.includes(phrase));
      expect(offenders, `banned phrase: ${phrase}`).toEqual([]);
    }
  });
});

describe("copy-ux 4d — required plain-language replacements", () => {
  it("D03 queue label explains what happens", () => {
    expect(zh["chat.queue.label"]).toContain("排队中");
    expect(zh["chat.queue.label"]).toContain("本轮结束后");
  });

  it("D05 attachment notice hides the internal directory", () => {
    expect(zh["chat.upload.notice"]).toBe("本次对话附件：{names}");
    expect(en["chat.upload.notice"]).toBe("Conversation attachments: {names}");
  });

  it("D06 saved-model error avoids container/hot-reload jargon", () => {
    expect(zh["chat.error.reloadConfig"]).toContain("重启工作环境");
    expect(zh["chat.error.reloadConfig"]).not.toContain("容器");
    expect(zh["ctx.sandbox.reloadFailed"]).not.toContain("热更新");
  });

  it("D07 SSE parse error becomes an actionable connection message", () => {
    expect(zh["ctx.sse.parseError"]).toBe("实时连接中断，正在自动重连");
    expect(en["ctx.sse.parseError"]).toMatch(/reconnect/i);
  });

  it("D10 hook filter is renamed to system events", () => {
    expect(zh["network.filter.hooks.label"]).toBe("系统事件");
    expect(zh["network.filter.hooks.description"]).not.toContain("钩子");
  });

  it("D11 missing MCP tools becomes plain external-tool wording", () => {
    expect(zh["network.detail.noMcpTools"]).toBe("没有接入外部工具");
  });

  it("D13 profile copy uses 智能体 throughout", () => {
    for (const key of [
      "profile.principal.desc",
      "profile.librarian.desc",
      "profile.trace.desc",
      "profile.default.role",
      "profile.default.desc",
    ]) {
      expect(zh[key]).toContain("智能体");
    }
  });

  it("D17 built-in tools read as plain sentences with technical details folded", () => {
    expect(zh["settings.builtinTools.tool.skill_search.title"]).toBe("技能库检索");
    expect(zh["settings.builtinTools.tool.get_domain_knowledge_local.title"]).toBe("本地知识库检索");
    expect(zh["settings.builtinTools.tool.search_papers_local.title"]).toBe("本地论文搜索");
    expect(zh["settings.builtinTools.tool.search_papers_local.desc"]).not.toContain("KB_source.json");
    expect(zh["settings.builtinTools.techDetails"]).toBe("技术详情");
    expect(zh["settings.builtinTools.techIntro"]).not.toMatch(/KB_source|MCP|search_papers_local/);
    expect(zh["settings.builtinTools.techId.skill_search"]).toContain("技能库检索");
    expect(zh["settings.builtinTools.techId.get_domain_knowledge_local"]).toContain("本地知识库检索");
    expect(zh["settings.builtinTools.tool.search_papers_local.tech"]).toBeUndefined();
  });

  it("D20 marketplace categories are translated", () => {
    expect(zh["marketplace.capability.skills"]).toBe("技能");
    expect(zh["marketplace.capability.mcp"]).toBe("外部工具");
    expect(zh["marketplace.capability.hooks"]).toBe("自动触发");
    expect(zh["marketplace.category.skills"]).toBe("技能");
  });

  it("D21 plugin trust warning speaks about the user's computer", () => {
    expect(zh["marketplace.executionTrustConfirm"]).toContain("在你的电脑上运行代码");
    expect(zh["marketplace.executionTrustConfirm"]).not.toContain("宿主进程");
  });

  it("D22 developer facts are renamed for the advanced section", () => {
    expect(zh["marketplace.details.repository"]).toBe("来源地址");
    expect(zh["marketplace.details.upstreamBranch"]).toBe("上游分支");
    expect(zh["marketplace.details.upstreamCommit"]).toBe("上游提交");
    expect(zh["marketplace.details.protocols"]).toBe("扩展协议");
  });

  it("D27 search failure reassures the user and offers diagnostics", () => {
    expect(zh["search.error.reassurance"]).toContain("不影响你的数据");
    expect(zh["search.copyDiagnostics"]).toBe("复制诊断信息");
  });

  it("D28 untitled sessions are named without a hash", () => {
    expect(zh["shell.untitledSession"]).toBe("未命名会话");
    expect(zh["shell.sessionCreated"]).toContain("创建于");
  });

  it("D01 placeholder is one plain sentence and @ teaching moved to a bubble", () => {
    for (const key of [
      "chat.placeholder",
      "chat.placeholder.withMcpAndFiles",
      "chat.placeholder.withMcpOnly",
      "chat.placeholder.withFilesOnly",
      "chat.placeholder.plain",
    ]) {
      expect(zh[key]).toBe("描述你的研究问题…");
    }
    expect(zh["chat.mention.hint"]).toContain("@");
    expect(zh["chat.mention.hint"]).toContain("外部工具");
  });

  it("D02 the process step is labelled as a tip, not a checklist item", () => {
    expect(zh["chat.onboarding.tip"]).toBe("提示");
  });
});

describe("copy-ux 4d — component contracts", () => {
  it("D24 SandboxStatus trigger goes through i18n", () => {
    const text = source("../components/shell/SandboxStatus.tsx");
    expect(text).not.toContain("<span>Sandbox</span>");
    expect(text).toContain('t("sandbox.trigger.label")');
  });

  it("D25 merges runtime and SSE into one connection chip", () => {
    const text = source("../components/shell/SandboxStatus.tsx");
    expect(text).not.toContain("sandbox.label.runtime");
    expect(text).not.toContain("sandbox.label.sse");
    expect(text).toContain("sandbox.conn.connected");
  });

  it("D26 keeps only disk/memory by default and folds admin facts", () => {
    const text = source("../components/shell/SandboxStatus.tsx");
    expect(text).toContain('t("sandbox.details.admin")');
    expect(text).not.toContain('t("sandbox.details.more")');
  });

  it("D27 does not print the raw provider error in the notice", () => {
    const text = source("../components/search/SearchDialog.tsx");
    expect(text).toContain('"search.copyDiagnostics"');
    expect(text).not.toContain("<code>{sessionsListError}</code>");
  });

  it("D22 repository link sits inside the advanced disclosure", () => {
    // The detail body moved into its own presentational component; the card
    // no longer carries technical facts at all.
    const text = source("../components/plugins/PluginDetailView.tsx");
    const advanced = text.indexOf('t("marketplace.details.advanced")');
    const repository = text.indexOf('t("marketplace.details.repository")');
    expect(advanced).toBeGreaterThan(-1);
    expect(repository).toBeGreaterThan(advanced);
  });

  it("D17 built-in tool ids live in one section-level technical disclosure", () => {
    const text = source("../components/settings/BuiltinToolsSection.tsx");
    expect(text).toContain("techDetails");
    expect(text).toContain("skill_search");
    expect(text).toContain("get_domain_knowledge_local");
    expect(text).not.toContain(".tech`");
  });

  it("D02 renders the third item as a tip rather than a numbered step", () => {
    const html = renderToStaticMarkup(
      <OnboardingCard
        steps={[true, true, false]}
        onAddProvider={() => undefined}
        onFocusComposer={() => undefined}
        onDismiss={() => undefined}
        t={(key) => zh[key] ?? key}
      />,
    );
    expect(html).toContain("onboarding-card__tip");
    expect(html).toContain("提示");
    expect(html).not.toContain("onboarding-card__step--static");
  });

  it("D28 detects synthesized placeholder titles", () => {
    expect(isUntitledSessionTitle("")).toBe(true);
    expect(isUntitledSessionTitle(undefined)).toBe(true);
    expect(isUntitledSessionTitle("Session a1b2c3d4")).toBe(true);
    expect(isUntitledSessionTitle("Untitled session")).toBe(true);
    expect(isUntitledSessionTitle("海马重放分析")).toBe(false);
    // The large first-screen heading follows the same rule as the toolbar.
    expect(source("../components/chat/PromptComposer.tsx")).toContain("isUntitledSessionTitle");
    // Sidebar and search rows use the localized label too.
    expect(displaySessionTitle("Untitled session", (key) => key)).toBe("shell.untitledSession");
    expect(displaySessionTitle("海马重放分析", (key) => key)).toBe("海马重放分析");
  });
});
