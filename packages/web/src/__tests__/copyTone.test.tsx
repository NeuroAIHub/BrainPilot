import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageSquarePlus, Package } from "lucide-react";
import { messages } from "../i18n/messages";
import type { Locale } from "../i18n/types";

// Round 15a — copy tone contract for the user-facing surfaces rewritten this
// round. The scan is catalogue-wide inside the five namespaces named in the
// brief (plus the dataset copy that lives in the marketplace bundle), so a new
// engineering word cannot slip in behind a key we did not touch.

vi.mock("../contexts/SessionContext", () => ({
  useSessions: () => ({
    subagents: [],
    interruptSubagent: async () => {},
    startDraftSession: vi.fn(),
    setCurrentView: vi.fn(),
  }),
}));
vi.mock("../i18n/useT", async () => {
  const actual = await vi.importActual<typeof import("../i18n/translate")>("../i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => actual.translate("zh-CN", key, vars) };
});

import { AgentNetwork } from "../components/session/AgentNetwork";
import { TraceGraphView } from "../components/session/TraceGraphView";
import { SettingsSectionState } from "../components/settings/SettingsSectionState";
import { DatasetEmptyState } from "../components/plugins/DatasetMarketplace";


const BANNED_ZH = [
  "协作",
  "洞察",
  "按需组合",
  "适用范围",
  "生态",
  "赋能",
  "能力矩阵",
  "编排",
  "载荷",
  "时序",
  "schema",
  "manifest",
  "token",
  "运行中台",
  "后端",
  "框架",
  "链路",
  "节点",
] as const;

// English values must not smuggle the same internal vocabulary past a zh-only
// check. Keep this list to exact product-copy concepts, not substrings inside
// identifiers such as "nodeId" (only values are scanned).
const BANNED_EN =
  /\b(collaborat\w*|insight\w*|ecosystem|empower\w*|orchestrat\w*|payload\w*|schemas?|manifests?|tokens?|backends?|frameworks?|pipelines?|nodes?)\b/i;

function catalogue(locale: Locale): Array<[string, string]> {
  // The brief names five namespaces; scanning the whole catalogue is stricter
  // and catches neighbouring copy such as overview.* and analytics.* that is
  // rendered on the same pages.
  return Object.entries(messages[locale]);
}

function cjkCount(value: string): number {
  return (value.match(/[\u3400-\u9fff]/g) ?? []).length;
}

function sentences(value: string): string[] {
  return value
    .split(/[。！？；\n]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const PAGE_TITLES = [
  "trace.agents.title",
  "trace.title",
  "marketplace.title",
  "marketplace.category.skills",
  "marketplace.category.knowledge",
  "marketplace.category.datasets",
  "marketplace.category.plugins",
  "datasets.libraryTitle",
  "settings.title",
  "settings.tab.account",
  "settings.tab.providers",
  "settings.tab.mcp",
  "settings.tab.plugins",
  "settings.tab.knowledgeBase",
  "settings.tab.preferences",
  "settings.account.title",
  "settings.providers.title",
  "settings.tools.title",
  "settings.plugins.title",
  "settings.prefs.title",
  "settings.builtinTools.title",
  "settings.mcp.title",
  "settings.kb.title",
] as const;

// One sentence that explains what appears here or what the section lets the
// user do. Values are enforced sentence by sentence: the brief permits a split
// when a single sentence would exceed 25 characters.
const DESCRIPTION_KEYS = [
  "trace.agents.desc",
  "trace.agents.emptyNoSession",
  "trace.agents.emptyNoEvents",
  "trace.desc",
  "trace.emptyNoSession",
  "trace.emptyNoNodes",
  "trace.noMatch",
  "network.empty",
  "network.sparseHint",
  "overview.idleSummary",
  "overview.activeSummary",
  "overview.waitingSummary",
  "overview.attentionSummary",
  "overview.finishedSummary",
  "marketplace.subtitle",
  "marketplace.empty",
  "marketplace.emptyFiltered",
  "marketplace.emptyCatalog",
  "marketplace.skillsEmpty",
  "marketplace.knowledgeEmpty",
  "marketplace.loadFailed",
  "marketplace.actionFailed",
  "marketplace.enableFailed",
  "marketplace.enabledNotice",
  "datasets.librarySubtitle",
  "datasets.empty",
  "datasets.emptyHint",
  "settings.account.desc",
  "settings.providers.desc",
  "settings.providers.emptyHint",
  "settings.tools.desc",
  "settings.builtinTools.desc",
  "settings.builtinTools.restartHint",
  "settings.plugins.description",
  "settings.plugins.emptyHint",
  "settings.mcp.desc",
  "settings.mcp.emptyHint",
  "settings.prefs.desc",
  "settings.kb.desc",
  "settings.kb.guide.intro",
  "settings.kb.guide.readyHint",
  "settings.kb.env.venvMissing",
  "settings.kb.env.ready",
  "settings.kb.env.notReady",
  "chat.status.requestFailed",
  "chat.noProvider.banner",
  "chat.provider.chooseModel",
  "chat.errorRecovery.auth",
  "chat.errorRecovery.model",
  "chat.errorRecovery.rateLimit",
  "chat.errorRecovery.timeout",
  "chat.errorRecovery.network",
  "chat.errorRecovery.context",
  "chat.errorRecovery.unknown",
  "chat.mention.files.needSandbox",
  "chat.mention.mcp.empty",
] as const;

const EMPTY_COPY_PAIRS = [
  ["trace.agents.desc", "trace.agents.emptyNoSession"],
  ["trace.desc", "trace.emptyNoSession"],
  ["trace.desc", "trace.emptyNoNodes"],
  ["marketplace.subtitle", "marketplace.emptyCatalog"],
  ["marketplace.subtitle", "marketplace.skillsEmpty"],
  ["marketplace.subtitle", "marketplace.knowledgeEmpty"],
  ["marketplace.subtitle", "datasets.empty"],
  ["settings.providers.desc", "settings.providers.emptyHint"],
  ["settings.tools.desc", "settings.mcp.emptyHint"],
  ["settings.plugins.description", "settings.plugins.emptyHint"],
] as const;

function normalizeSentence(value: string): string {
  return value
    .replace(/^(这里会显示|开始一个对话后[，,]?\s*这里会显示|开始对话后[，,]?\s*这里会显示|查看)/, "")
    .replace(/[。！？；，、\s]/g, "");
}

describe("copy tone — forbidden vocabulary", () => {
  it.each(["zh-CN", "en-US"] as const)("does not expose internal vocabulary in %s", (locale) => {
    const offenders = catalogue(locale)
      .filter(([, value]) => {
        // Placeholders are internal variable names and never rendered as-is.
        const visible = value.replace(/\{[^}]+\}/g, "");
        if (locale === "zh-CN") return BANNED_ZH.some((word) => visible.includes(word));
        return BANNED_EN.test(visible);
      })
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });
});

describe("copy tone — lengths", () => {
  it("keeps page/section titles at or under 20 Chinese characters", () => {
    const zh = messages["zh-CN"];
    const offenders = PAGE_TITLES
      .map((key) => [key, zh[key] ?? ""] as const)
      .filter(([, value]) => cjkCount(value) > 20)
      .map(([key, value]) => `${key}: ${value} (${cjkCount(value)})`);
    expect(offenders).toEqual([]);
  });

  it("keeps each explanatory sentence at or under 25 Chinese characters", () => {
    const zh = messages["zh-CN"];
    const offenders: string[] = [];
    for (const key of DESCRIPTION_KEYS) {
      const value = zh[key] ?? "";
      for (const sentence of sentences(value)) {
        if (cjkCount(sentence) > 25) {
          offenders.push(`${key}: ${sentence} (${cjkCount(sentence)})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every Chinese sentence in the catalogue at or under 25 characters", () => {
    const offenders: string[] = [];
    for (const [key, value] of catalogue("zh-CN")) {
      for (const sentence of sentences(value)) {
        if (cjkCount(sentence) > 25) {
          offenders.push(`${key}: ${sentence} (${cjkCount(sentence)})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps primary button labels between 2 and 6 Chinese characters", () => {
    const zh = messages["zh-CN"];
    const buttonKeys = [
      "trace.emptyAction",
      "trace.fitGraph",
      "trace.resetFilters",
      "network.emptyAction",
      "marketplace.install",
      "marketplace.enable",
      "marketplace.disable",
      "marketplace.update",
      "marketplace.uninstall",
      "marketplace.retry",
      "marketplace.openResources",
      "marketplace.manage",
      "datasets.downloadShort",
      "datasets.recheckTools",
      "datasets.resetFilters",
      "datasets.cancel",
      "settings.section.retry",
      "settings.providers.add",
      "settings.providers.test",
      "settings.providers.edit",
      "settings.providers.use",
      "settings.providers.remove",
      "settings.mcp.addServer",
      "settings.mcp.edit",
      "settings.mcp.remove",
      "settings.kb.env.recheck",
      "settings.kb.inv.refresh",
      "settings.kb.guide.addButton",
      "settings.kb.guide.setupButton",
      "settings.kb.guide.buildButton",
      "settings.kb.guide.openAdvanced",
      "settings.kb.guide.retryUpload",
      "settings.kb.guide.chooseAnother",
      "settings.kb.env.setupFullButton",
      "settings.kb.env.reinstallButton",
      "settings.kb.env.downloadModelsButton",
      "settings.kb.start",
      "settings.kb.cancel",
      "chat.errorRecovery.retry",
      "chat.errorRecovery.edit",
      "chat.errorRecovery.newChat",
      "chat.errorRecovery.changeModel",
      "chat.errorRecovery.providerSettings",
    ] as const;
    const offenders = buttonKeys
      .map((key) => [key, zh[key] ?? ""] as const)
      .filter(([, value]) => {
        const count = cjkCount(value);
        return count < 2 || count > 6;
      })
      .map(([key, value]) => `${key}: ${value} (${cjkCount(value)})`);
    expect(offenders).toEqual([]);
  });
});

describe("copy tone — subtitles and empty states say different things", () => {
  it.each(EMPTY_COPY_PAIRS)("%s and %s are not the same sentence", (subtitleKey, emptyKey) => {
    const zh = messages["zh-CN"];
    expect(normalizeSentence(zh[subtitleKey] ?? "")).not.toBe(normalizeSentence(zh[emptyKey] ?? ""));
  });
});

describe("copy tone — empty states carry an icon and an icon-bearing action", () => {
  function svgCount(html: string): number {
    return (html.match(/<svg\b/g) ?? []).length;
  }

  it("renders the Agents empty state with an empty icon and an action icon", () => {
    const html = renderToStaticMarkup(
      <AgentNetwork
        agents={[]}
        messages={[]}
        agentFilters={{}}
        onSetAgentFilter={() => {}}
        messageFilters={[]}
        onSetMessageFilterEnabled={() => {}}
        hiddenErrorsCount={0}
      />,
    );
    expect(svgCount(html)).toBeGreaterThanOrEqual(2);
  });

  it("renders the Process empty state with an empty icon and an action icon", () => {
    const html = renderToStaticMarkup(
      <TraceGraphView
        nodes={[]}
        direction="LR"
        selectedNodeId={null}
        onSelectNode={() => {}}
        zoom={1}
        onZoomChange={() => {}}
        emptyLabel={messages["zh-CN"]["trace.emptyNoSession"]}
        emptyAction={<button type="button"><MessageSquarePlus size={16} />新建对话</button>}
      />,
    );
    expect(svgCount(html)).toBeGreaterThanOrEqual(2);
  });

  it("renders the dataset empty state with an icon and an icon-bearing reset action", () => {
    const html = renderToStaticMarkup(
      <DatasetEmptyState
        title={messages["zh-CN"]["datasets.empty"]}
        hint={messages["zh-CN"]["datasets.emptyHint"]}
        resetLabel={messages["zh-CN"]["datasets.resetFilters"]}
        onReset={() => {}}
        showReset
      />,
    );
    expect(svgCount(html)).toBeGreaterThanOrEqual(2);
  });

  it("renders the shared Settings empty state with an empty icon and a retry icon", () => {
    const html = renderToStaticMarkup(
      <SettingsSectionState
        status="empty"
        message={messages["zh-CN"]["marketplace.emptyCatalog"]}
        retryLabel={messages["zh-CN"]["marketplace.refresh"]}
        onRetry={() => {}}
        icon={<Package size={32} />}
      />,
    );
    expect(svgCount(html)).toBeGreaterThanOrEqual(2);
  });
});
