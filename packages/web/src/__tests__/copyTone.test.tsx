import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageSquarePlus, Package } from "lucide-react";
import { messages } from "../i18n/messages";
import type { Locale } from "../i18n/types";

// Round 23c — concise copy contract for the user-facing surfaces.
//
// Categories are explicit key lists so the rule for each class is visible:
//   status   ≤ 6 Chinese characters, no sentence punctuation, "…" while running
//   error    ≤ 12 Chinese characters, a fact, no sentence punctuation
//   retained description ≤ 14 Chinese characters (only kept when removing it
//            would make the user take a wrong action or lose data)
//   empty    ≤ 8 Chinese characters
//   button   2–4 Chinese verb characters
//
// The 15a engineering-jargon ban stays in force; the 15a chatty register is
// now banned instead of encouraged.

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

// 15a engineering register, retained.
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

const BANNED_EN =
  /\b(collaborat\w*|insight\w*|ecosystem|empower\w*|orchestrat\w*|payload\w*|schemas?|manifests?|tokens?|backends?|frameworks?|pipelines?|nodes?)\b/i;

// 15a chatty register: these made the UI read like a conversation.
const CHATTY_ZH = [
  "就行",
  "看看",
  "挑你",
  "挑个",
  "装进来",
  "改改",
  "没跑成",
  "没做成",
  "等太久",
  "连不上",
  "打不开",
  "搞",
  "弄",
  "别处",
  "别的",
  "别再",
  "吧",
  "呢",
  "啦",
  "哦",
  "咱",
  "一下",
  "这次",
  "还没",
  "尚未",
  "不能",
  "没法",
  "你的",
  "请您",
] as const;

// Home-page copy is confirmed by the operator. It predates the concise-copy
// pass and is exempt from the length and second-person rules; keep it byte for
// byte instead of rewriting it to fit the general contract.
const HOME_EXCEPTION_KEYS: readonly string[] = [
  "chat.heading",
  "chat.placeholder",
  "chat.placeholder.withMcpAndFiles",
  "chat.placeholder.withMcpOnly",
  "chat.placeholder.withFilesOnly",
  "chat.placeholder.plain",
  "chat.suggestion.1",
  "chat.suggestion.2",
  "chat.suggestion.3",
  "chat.suggestion.4",
] as const;

// Per-class key lists. A key may not appear in two classes.
const STATUS_KEYS = [
  "chat.generating",
  "chat.streamingPending",
  "chat.streaming",
  "chat.thinking",
  "chat.stoppedByUser",
  "chat.queue.label",
  "chat.awaitingAnswer",
  "chat.toolStatus.completed",
  "chat.toolStatus.failed",
  "chat.toolStatus.interrupted",
  "chat.runningScripts.pending",
  "chat.mention.loading",
  "chat.upload.uploading",
  "upload.uploading",
  "upload.processing",
  "chat.status.startSandbox",
  "chat.status.preparing",
  "chat.status.connecting",
  "chat.status.reconnecting",
  "chat.status.awaiting",
  "chat.status.awaitingSlow",
  "chat.history.loading",
  "chat.compaction.start",
  "chat.compaction.aborted",
  "chat.compaction.done",
  "chat.retry.title",
  "chat.retry.cancelled",
  "chat.resources.loading",
  "chat.resources.tool.failed",
  "chat.resources.tool.connecting",
  "chat.stoppingTask",
  "chat.stoppingScript",
  "chat.agentThinking",
  "chat.system.info",
  "chat.system.warning",
  "chat.system.error",
  "chat.system.fatal",
  "sandbox.conn.disconnected",
  "sandbox.conn.connected",
  "sandbox.conn.connecting",
  "sandbox.conn.creating",
  "sandbox.status.creating",
  "sandbox.status.rebuilding",
  "sandbox.status.destroying",
  "sandbox.status.missing",
  "sandbox.status.running",
  "sandbox.status.runningDisconnected",
  "network.subagentStatus.queued",
  "network.subagentStatus.waiting_for_capacity",
  "network.subagentStatus.running",
  "network.subagentStatus.succeeded",
  "network.subagentStatus.blocked",
  "network.subagentStatus.failed",
  "network.subagentStatus.cancelled",
  "network.subagentStatus.timed_out",
  "network.subagentStatus.interrupted",
  "network.subagentStatus.unknown",
  "network.status.running",
  "network.status.idle",
  "network.status.error",
  "network.status.stopped",
  "network.status.live",
  "network.status.dormant",
  "network.detail.dormant",
  "network.detail.notSpawned",
  "network.detail.notAlive",
  "network.detail.idleWaiting",
  "network.detail.runningTask",
  "datasets.job.queued",
  "datasets.job.downloading",
  "datasets.job.completed",
  "datasets.job.failed",
  "datasets.job.cancelled",
  "marketplace.status.notInstalled",
  "marketplace.status.disabled",
  "marketplace.status.enabled",
  "marketplace.status.incompatible",
  "settings.providers.health.unknown",
  "settings.providers.health.healthy",
  "settings.providers.health.degraded",
  "settings.providers.health.unavailable",
  "shell.bootstrapping",
  "search.loading",
  "sidebar.loading",
  "quota.fm.loading",
  "demo.packing",
  "files.packing",
  "files.deleting",
  "files.live",
  "files.offline",
  "files.editor.saving",
  "files.preview.downloading",
] as const;

const IN_PROGRESS_KEYS = [
  "chat.generating",
  "chat.streamingPending",
  "chat.thinking",
  "chat.mention.loading",
  "chat.upload.uploading",
  "upload.uploading",
  "upload.processing",
  "chat.status.preparing",
  "chat.status.connecting",
  "chat.status.reconnecting",
  "chat.status.awaiting",
  "chat.status.awaitingSlow",
  "chat.history.loading",
  "chat.compaction.start",
  "chat.resources.loading",
  "chat.resources.tool.connecting",
  "sandbox.conn.connecting",
  "sandbox.conn.creating",
  "sandbox.status.creating",
  "sandbox.status.rebuilding",
  "sandbox.status.destroying",
  "datasets.job.downloading",
  "marketplace.restart.restarting",
  "shell.bootstrapping",
  "search.loading",
  "sidebar.loading",
  "quota.fm.loading",
  "demo.packing",
  "files.packing",
  "files.deleting",
  "files.editor.saving",
  "files.preview.downloading",
] as const;

const ERROR_TITLE_KEYS = [
  "chat.status.requestFailed",
  "chat.status.operationFailed",
  "chat.status.attachmentFailed",
  "chat.status.modelUnavailable",
  "chat.system.writeDenied",
  "chat.agentDir.unwritable",
  "chat.mention.mcp.error",
  "chat.mention.files.error",
  "chat.provider.loadFailed",
  "chat.resources.tools.loadFailed",
  "chat.provider.refreshFailed",
  "chat.history.loadFailed",
  "chat.history.refreshFailed",
  "chat.error.saveModel",
  "chat.compaction.failed",
  "chat.errorRecovery.auth",
  "chat.errorRecovery.model",
  "chat.errorRecovery.noProvider",
  "chat.errorRecovery.balance",
  "chat.errorRecovery.rateLimit",
  "chat.errorRecovery.timeout",
  "chat.errorRecovery.network",
  "chat.errorRecovery.context",
  "chat.errorRecovery.unknown",
  "ctx.session.loadFailed",
  "ctx.session.updateFailed",
  "ctx.session.deleteFailed",
  "ctx.session.createFailed",
  "ctx.session.sendFailed",
  "ctx.session.sendTimeout",
  "ctx.session.interruptFailed",
  "ctx.session.refreshFailed",
  "ctx.sandbox.loadFailed",
  "ctx.sandbox.createFailed",
  "ctx.sandbox.rebuildFailed",
  "ctx.sandbox.deleteFailed",
  "ctx.sandbox.reloadFailed",
  "ctx.sse.parseError",
  "sidebar.list.unavailable",
  "sidebar.list.refreshFailed",
  "search.loadFailed",
  "search.refreshFailed",
  "quota.fm.loadFailed",
  "quota.warning.title",
  "quota.critical.title",
  "quota.critical.unavailable",
  "files.error.notRunning",
  "files.error.loadFailed",
  "files.error.downloadFailed",
  "files.error.refreshFailed",
  "files.error.previewFailed",
  "files.error.loadPreviewFailed",
  "files.error.invalidLink",
  "files.error.linkNotFound",
  "files.error.linkNotFile",
  "files.error.uploadFailed",
  "files.error.deleteFailed",
  "files.editor.saveFailed",
  "files.editor.backgroundSaveFailed",
  "sandbox.logs.failed",
  "sandbox.status.error",
  "sandbox.status.quotaExceeded",
  "trace.loadFailed",
  "trace.checkpoint.restoreFailed",
  "network.subagents.noReason",
  "marketplace.loadFailed",
  "marketplace.actionFailed",
  "marketplace.enableFailed",
  "marketplace.status.runtimeFailed",
  "marketplace.mcp.failed",
  "marketplace.mcp.degraded",
  "demo.error.build",
  "demo.error.parse",
  "demo.error.tooLarge",
  "terminal.connectFailed",
  "settings.loadFailed",
  "settings.providers.loadFailed",
  "settings.mcp.loadFailed",
  "settings.plugins.loadFailed",
  "settings.plugins.toggleFailed",
  "settings.builtinTools.loadFailed",
  "settings.builtinTools.saveFailed",
  "settings.builtinTools.saveFailedShort",
  "settings.providers.saveFailed",
  "settings.mcp.saveFailed",
  "settings.mcp.removeFailed",
  "settings.mcp.byok.saveFailed",
  "settings.mcp.byok.clearFailed",
  "settings.kb.guide.errorTitle",
  "settings.kb.guide.upload.failed",
  "settings.kb.error.missingOcrPreset",
  "settings.kb.error.missingOcrKey",
  "settings.kb.error.missingOcrBaseUrl",
  "settings.kb.error.missingOcrModel",
  "settings.kb.error.missingMetaKey",
] as const;

const EMPTY_KEYS = [
  "marketplace.empty",
  "marketplace.emptyCatalog",
  "marketplace.skillsEmpty",
  "marketplace.knowledgeEmpty",
  "marketplace.emptyFiltered",
  "datasets.empty",
  "datasets.noDownloads",
  "trace.agents.emptyNoSession",
  "trace.agents.emptyNoEvents",
  "trace.emptyNoSession",
  "trace.emptyNoNodes",
  "trace.noMatch",
  "network.empty",
  "network.sparseHint",
  "sidebar.empty",
  "search.empty",
  "chat.mention.empty",
  "chat.mention.mcp.empty",
  "chat.resources.empty.skills",
  "chat.resources.empty.knowledgeBases",
  "chat.resources.empty.datasets",
  "chat.resources.empty.tools",
  "files.tier.empty",
  "files.tier.emptyData",
  "settings.providers.empty",
  "settings.mcp.empty",
  "settings.plugins.empty",
  "analytics.empty",
  "timeline.empty",
  "demo.landing.fromSession.empty",
  "demo.conversation.empty",
  "demo.files.empty",
] as const;

// Kept only because removing them would cause a wrong action or data loss.
const RETAINED_DESCRIPTION_KEYS = [
  "settings.builtinTools.restartHint",
  "settings.prefs.themeDesc",
  "settings.prefs.languageDesc",
  "settings.prefs.confirmDangerousDesc",
  "settings.prefs.notifyDoneDesc",
  "settings.kb.env.setupHint",
  "settings.kb.env.setupFullHint",
  "settings.kb.env.reinstallHint",
  "settings.kb.env.hfTokenHint",
  "settings.kb.env.hfTokenIgnoredByMirror",
  "settings.kb.env.usePipMirrorHint",
  "settings.providerForm.contextWindowHint",
  "settings.providerForm.maxTokensHint",
  "settings.providerForm.smallContextWindowHint",
  "settings.providerForm.modelsHint",
  "settings.kb.ocrPreset.hint",
  "settings.kb.ocrPrompt.hint",
  "settings.kb.useHfMirrorHint",
  "settings.kb.guide.setupEstimate",
  "settings.kb.guide.buildHint",
  "settings.kb.guide.readyHint",
  "settings.kb.guide.errorHint",
  "settings.kb.ready.stale",
  "network.detail.filtersNote",
  "chat.mention.hint",
  "chat.modelControl.fixedHint",
  "chat.history.updateLocal",
  "chat.history.updateHosted",
  "files.tier.workspaceHint",
  "files.tier.draftHint",
  "files.tier.dataHint",
  "datasets.credentialsHint",
  "datasets.queueHint",
  "datasets.fullHint",
  "sandbox.empty",
  "demo.privacyNotice",
  "quota.warning.body2",
  "marketplace.uninstallHint",
  "marketplace.executionTrustConfirm",
  "marketplace.details.localCodeWarning",
  "trace.checkpoint.staleGuidance",
  "trace.checkpoint.activeGuidance",
  "trace.checkpoint.conflictGuidance",
  "trace.checkpoint.recoveryFailedGuidance",
  "chat.resources.hint",
  "chat.resources.unsupported",
  "chat.resources.tools.hint",
  "chat.resources.tools.globalOff",
  "chat.link.sandboxLocal",
  "marketplace.unavailable.description",
] as const;

const BUTTON_KEYS = [
  "sidebar.newChat",
  "sidebar.list.retry",
  "sidebar.delete.confirm",
  "sidebar.delete.cancel",
  "marketplace.install",
  "marketplace.enable",
  "marketplace.disable",
  "marketplace.update",
  "marketplace.uninstall",
  "marketplace.retry",
  "marketplace.refresh",
  "marketplace.openResources",
  "marketplace.manage",
  "marketplace.details",
  "marketplace.open",
  "marketplace.close",
  "marketplace.trust.cancel",
  "marketplace.trust.confirm",
  "marketplace.restart.now",
  "marketplace.restart.later",
  "marketplace.restart.restarting",
  "marketplace.uninstallCancel",
  "datasets.downloadShort",
  "datasets.recheckTools",
  "datasets.resetFilters",
  "datasets.cancel",
  "datasets.useInResearch",
  "datasets.openFiles",
  "datasets.installHelp",
  "datasets.providerInstructions",
  "datasets.openProvider",
  "datasets.startDownload",
  "datasets.download",
  "datasets.refresh",
  "datasets.clearCompare",
  "datasets.compare",
  "settings.section.retry",
  "settings.providers.add",
  "settings.providers.test",
  "settings.providers.use",
  "settings.providers.edit",
  "settings.providers.remove",
  "settings.providers.removeLastCancel",
  "settings.providers.removeLastConfirm",
  "settings.mcp.addServer",
  "settings.mcp.edit",
  "settings.mcp.remove",
  "settings.mcp.byok.save",
  "settings.mcp.byok.replace",
  "settings.mcp.byok.clear",
  "settings.providerForm.cancel",
  "settings.providerForm.save",
  "settings.mcpForm.cancel",
  "settings.mcpForm.save",
  "settings.kb.start",
  "settings.kb.cancel",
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
  "chat.errorRecovery.retry",
  "chat.errorRecovery.edit",
  "chat.errorRecovery.newChat",
  "chat.errorRecovery.changeModel",
  "chat.errorRecovery.providerSettings",
  "chat.ask.submit",
  "chat.retry.cancel",
  "chat.resources.clear",
  "chat.resources.collapse",
  "chat.provider.retry",
  "chat.history.retry",
  "chat.history.retryAfterUpdate",
  "chat.copy",
  "chat.onboarding.dismiss",
  "files.download",
  "files.delete",
  "files.editor.save",
  "files.editor.reload",
  "files.editor.overwrite",
  "files.error.notRunningCta",
  "files.preview.download",
  "files.preview.useInConversation",
  "files.preview.restore",
  "files.preview.close",
  "quota.warning.ack",
  "quota.warning.close",
  "quota.fm.delete",
  "trace.emptyAction",
  "trace.fitGraph",
  "trace.resetFilters",
  "trace.checkpoint.restore",
  "trace.checkpoint.causalRollback",
  "trace.checkpoint.restoreSnapshot",
  "trace.checkpoint.cancel",
  "trace.checkpoint.confirm",
  "trace.node.acceptDependency",
  "trace.node.rejectDependency",
  "network.emptyAction",
  "network.subagents.stop",
  "demo.transport.play",
  "demo.transport.pause",
  "demo.transport.prev",
  "demo.transport.next",
  "demo.transport.restart",
  "demo.exportButton",
  "demo.reselect",
  "sandbox.action.rebuild",
  "sandbox.action.refresh",
  "sandbox.action.logs",
  "sandbox.action.delete",
  "sandbox.action.build",
  "search.close",
] as const;

// Descriptions that were deliberately removed; their DOM element is gone too.
const DELETED_DESCRIPTION_KEYS = [
  "marketplace.subtitle",
  "trace.agents.desc",
  "trace.desc",
  "datasets.librarySubtitle",
  "settings.tools.desc",
  "settings.plugins.description",
  "settings.providers.desc",
  "settings.mcp.desc",
  "settings.prefs.desc",
  "settings.account.desc",
  "settings.builtinTools.desc",
  "settings.kb.desc",
  "settings.kb.guide.intro",
  "settings.kb.guide.addHint",
  "settings.plugins.emptyHint",
  "settings.providers.emptyHint",
  "settings.mcp.emptyHint",
  "marketplace.emptyHint",
  "datasets.emptyHint",
  "datasets.discoverHint",
  "datasets.libraryHint",
  "datasets.commandHint",
  "datasets.installToolsHint",
  "files.error.notRunningHint",
  "chat.onboarding.step.track",
  "chat.onboarding.tip",
  "demo.landing.subtitle",
  "demo.landing.fromSession.desc",
  "demo.landing.import.desc",
  "overview.tipPrefix",
  "overview.tipSuffix",
  "trace.node.confidenceHint",
  "trace.node.technicalHint",
  "network.detail.displayOptionsHint",
  "network.detail.techHint",
  "settings.builtinTools.techIntro",
  "settings.builtinTools.techPaperIndex",
] as const;

function catalogue(locale: Locale): Array<[string, string]> {
  return Object.entries(messages[locale]);
}

function cjkCount(value: string): number {
  return (value.match(/[\u3400-\u9fff]/g) ?? []).length;
}

function endsSentence(value: string): boolean {
  return /[。！？]$/.test(value);
}

function offenders(
  keys: readonly string[],
  check: (value: string) => string | null,
): string[] {
  const zh = messages["zh-CN"];
  return keys
    .map((key) => {
      const reason = check(zh[key] ?? "");
      return reason ? `${key}: ${zh[key] ?? ""} (${reason})` : null;
    })
    .filter((entry): entry is string => Boolean(entry));
}

describe("copy tone — forbidden vocabulary", () => {
  it.each(["zh-CN", "en-US"] as const)("does not expose internal vocabulary in %s", (locale) => {
    const bad = catalogue(locale)
      .filter(([, value]) => {
        const visible = value.replace(/\{[^}]+\}/g, "");
        if (locale === "zh-CN") return BANNED_ZH.some((word) => visible.includes(word));
        return BANNED_EN.test(visible);
      })
      .map(([key, value]) => `${key}: ${value}`);
    expect(bad).toEqual([]);
  });

  it("does not use the 15a chatty register in zh-CN", () => {
    const bad = catalogue("zh-CN")
      .filter(([key, value]) => !HOME_EXCEPTION_KEYS.includes(key)
        && CHATTY_ZH.some((word) => value.includes(word)))
      .map(([key, value]) => `${key}: ${value}`);
    expect(bad).toEqual([]);
  });

  it("does not address the reader in the second person", () => {
    const bad = catalogue("zh-CN")
      .filter(([key, value]) => !HOME_EXCEPTION_KEYS.includes(key)
        && (value.includes("你") || value.includes("您")))
      .map(([key, value]) => `${key}: ${value}`);
    expect(bad).toEqual([]);
  });
});

describe("copy tone — class lengths", () => {
  it("keeps status at or under 6 Chinese characters", () => {
    expect(offenders(STATUS_KEYS, (value) =>
      cjkCount(value) > 6 ? `${cjkCount(value)}` : endsSentence(value) ? "sentence punctuation" : null,
    )).toEqual([]);
  });

  it("uses an ellipsis for running status", () => {
    const zh = messages["zh-CN"];
    const bad = IN_PROGRESS_KEYS
      .filter((key) => !(zh[key] ?? "").endsWith("…"))
      .map((key) => `${key}: ${zh[key] ?? ""}`);
    expect(bad).toEqual([]);
  });

  it("keeps error titles at or under 12 Chinese characters", () => {
    expect(offenders(ERROR_TITLE_KEYS, (value) =>
      cjkCount(value) > 12 ? `${cjkCount(value)}` : endsSentence(value) ? "sentence punctuation" : null,
    )).toEqual([]);
  });

  it("keeps retained descriptions at or under 14 Chinese characters", () => {
    expect(offenders(RETAINED_DESCRIPTION_KEYS, (value) =>
      cjkCount(value) > 14 ? `${cjkCount(value)}` : null,
    )).toEqual([]);
  });

  it("keeps empty states at or under 8 Chinese characters", () => {
    expect(offenders(EMPTY_KEYS, (value) =>
      cjkCount(value) > 8 ? `${cjkCount(value)}` : endsSentence(value) ? "sentence punctuation" : null,
    )).toEqual([]);
  });

  it("keeps primary buttons between 2 and 4 Chinese characters", () => {
    expect(offenders(BUTTON_KEYS, (value) => {
      const count = cjkCount(value);
      return count < 2 || count > 4 ? `${count}` : null;
    })).toEqual([]);
  });

  it("keeps classified Chinese interface text at or under 14 characters", () => {
    // The umbrella length rule covers interface copy only. Content-style text
    // (the operator-confirmed home examples) is exempt; catalogue descriptions
    // live in their own data files and are not part of the message catalogue.
    const bad = catalogue("zh-CN")
      .filter(([key, value]) => !HOME_EXCEPTION_KEYS.includes(key) && cjkCount(value) > 14)
      .map(([key, value]) => `${key}: ${value} (${cjkCount(value)})`);
    expect(bad).toEqual([]);
  });

  it("uses 对话 rather than 会话 in Chinese interface text", () => {
    const bad = catalogue("zh-CN")
      .filter(([, value]) => value.includes("会话"))
      .map(([key, value]) => `${key}: ${value}`);
    expect(bad).toEqual([]);
  });

  it("never ends a Chinese value with a full stop or exclamation mark", () => {
    const bad = catalogue("zh-CN")
      .filter(([, value]) => /[。！]$/.test(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(bad).toEqual([]);
  });

  it("never ends an English status or error with a full stop", () => {
    const en = messages["en-US"];
    const bad = [...STATUS_KEYS, ...ERROR_TITLE_KEYS]
      .filter((key) => /[.!]$/.test((en[key] ?? "").trim()))
      .map((key) => `${key}: ${en[key] ?? ""}`);
    expect(bad).toEqual([]);
  });

  it("categorises every key at most once", () => {
    const all = [...STATUS_KEYS, ...ERROR_TITLE_KEYS, ...EMPTY_KEYS, ...RETAINED_DESCRIPTION_KEYS, ...BUTTON_KEYS];
    expect(new Set(all).size).toBe(all.length);
  });

  it("removes the deleted descriptions instead of leaving their text behind", () => {
    const zh = messages["zh-CN"];
    const en = messages["en-US"];
    const bad = DELETED_DESCRIPTION_KEYS
      .filter((key) => (zh[key] ?? "") !== "" || (en[key] ?? "") !== "")
      .map((key) => `${key}: ${zh[key] ?? ""} / ${en[key] ?? ""}`);
    expect(bad).toEqual([]);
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
        hint=""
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
