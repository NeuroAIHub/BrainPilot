import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  InstalledPlugin,
  MarketplaceEntry,
  PluginManifest,
  PluginMarketCapability,
} from "@brainpilot/plugin-sdk";
import { messages } from "../i18n/messages";
import { translate } from "../i18n/translate";
import type { Locale } from "../i18n/types";
import { SettingsSectionState } from "../components/settings/SettingsSectionState";
import { PluginCardView } from "../components/plugins/PluginCardView";
import { PluginDetailView } from "../components/plugins/PluginDetailView";
import { PluginTrustDialog } from "../components/plugins/PluginTrustDialog";
import { categoryForMarketplaceEntry, matchesMarketplaceQuery } from "../components/plugins/PluginMarketplace";
import {
  PLUGIN_CAPABILITY_FILTERS,
  findPluginTrustReturnFocus,
  installedPluginViewStatus,
  matchesPluginCapability,
  permissionKeys,
  pluginCapabilityTags,
  pluginDisplayName,
  pluginPrimaryAction,
  pluginPurpose,
  pluginRuntimeFailed,
  pluginSearchText,
  pluginTasks,
  pluginViewStatus,
  shouldConfirmEnable,
  sortPluginEntries,
  statusLabelKey,
  trustDialogKeyAction,
} from "../components/plugins/pluginCatalog";

const zh = messages["zh-CN"];
const en = messages["en-US"];

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const t = (locale: Locale) => (key: string, vars?: Record<string, string | number>) =>
  translate(locale, key, vars);

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: "org.example.preview",
    version: "1.2.3",
    apiVersion: "1",
    displayName: "Example Preview",
    description: "A plain manifest description.",
    kind: "previewer",
    permissions: ["read:workspace"],
    ...overrides,
  };
}

type MarketEntry = MarketplaceEntry & { compatibility: NonNullable<MarketplaceEntry["compatibility"]> };

function entry(overrides: Partial<MarketEntry> = {}): MarketEntry {
  return {
    manifest: manifest(),
    publisher: "Example Publisher",
    verified: true,
    compatibility: {
      brainpilotVersion: "0.2.3",
      requiredRange: ">=0.2.0 <0.3.0",
      declared: true,
      compatible: true,
      status: "compatible",
      issues: [],
    },
    latestCompatibleVersion: "1.2.3",
    license: "MIT",
    repositoryUrl: "https://example.test/repo",
    sourceFormat: "brainpilot",
    ...overrides,
  };
}

function installed(overrides: Partial<InstalledPlugin> = {}): InstalledPlugin {
  return {
    manifest: manifest(),
    publisher: "Example Publisher",
    verified: true,
    enabled: false,
    installedAt: "2026-01-01T00:00:00.000Z",
    activeVersion: "1.2.3",
    compatibility: {
      brainpilotVersion: "0.2.3",
      requiredRange: ">=0.2.0 <0.3.0",
      declared: true,
      compatible: true,
      status: "compatible",
      issues: [],
    },
    ...overrides,
  };
}

const builtin = (id: string, displayName: string, description: string, extra: Partial<MarketplaceEntry> = {}) =>
  entry({
    manifest: manifest({ id, displayName, description }),
    ...extra,
  });

const monitor = builtin("org.brainpilot.monitor", "Monitor", "Run bounded background commands.", {
  capabilities: ["runtime-tools"],
  executesLocalCode: true,
  manifest: manifest({ id: "org.brainpilot.monitor", displayName: "Monitor", description: "Run bounded background commands.", kind: undefined, permissions: ["read:workspace", "process:background"] }),
});
const nifti = builtin("org.brainpilot.nifti-viewer", "Neuroscience Data Viewer", "Read-only NIfTI preview.", {
  capabilities: [],
  manifest: manifest({ id: "org.brainpilot.nifti-viewer", displayName: "Neuroscience Data Viewer", description: "Read-only NIfTI preview.", kind: "previewer" }),
});
const playwright = builtin("org.brainpilot.playwright-mcp", "Playwright Browser Automation", "Browser automation tools.", {
  capabilities: ["mcp"],
  executesLocalCode: true,
});
const superpowers = builtin("external.superpowers", "Superpowers", "Engineering workflow skills.", {
  capabilities: ["skills"],
  executesLocalCode: true,
});

const noop = () => undefined;

function renderCard(
  item: MarketplaceEntry,
  options: {
    locale?: Locale;
    installedEntry?: InstalledPlugin;
    update?: { updateAvailable: boolean; latestVersion: string };
    localeKey?: string;
  } = {},
) {
  return renderToStaticMarkup(
    <PluginCardView
      entry={item}
      installed={options.installedEntry}
      update={options.update as never}
      locale={options.locale ?? "zh-CN"}
      t={t(options.locale ?? "zh-CN")}
      busy={false}
      onOpenDetails={noop}
      onInstall={noop}
      onUpdate={noop}
      onToggle={noop}
    />,
  );
}

function renderDetail(item: MarketplaceEntry, options: { installedEntry?: InstalledPlugin } = {}) {
  return renderToStaticMarkup(
    <PluginDetailView
      entry={item}
      installed={options.installedEntry}
      locale="zh-CN"
      t={t("zh-CN")}
      busy={false}
      onClose={noop}
      onInstall={noop}
      onUpdate={noop}
      onUninstall={noop}
      onRollback={noop}
      onToggle={noop}
    />,
  );
}

describe("hard requirement 1 — cards carry only the allowed content and one primary action", () => {
  it("renders icon, Chinese name, one-sentence purpose, capability tag and status/action only", () => {
    const html = renderCard(nifti);
    expect(html).toContain("plugin-card__icon");
    expect(html).toContain("脑影像查看器");
    expect(html).toContain("在文件栏预览 .nii 影像");
    expect(html).toContain("文件预览");
    expect(html).not.toContain("Neuroscience Data Viewer");
    expect(html).not.toContain("Read-only NIfTI preview.");
    expect(html).not.toContain("Example Publisher");
    expect(html).not.toContain("BrainPilot");
    expect(html).not.toMatch(/>v\d/);
    expect(html).not.toContain("文件预览器");
    expect((html.match(/data-plugin-toggle-id=/g) ?? [])).toHaveLength(1);
  });

  it("keeps exactly one primary action per state", () => {
    expect(renderCard(nifti)).toContain("安装");
    expect(renderCard(nifti, { installedEntry: installed({ manifest: nifti.manifest }) })).toContain("启用");
    const enabled = renderCard(nifti, {
      installedEntry: installed({ manifest: nifti.manifest, enabled: true }),
    });
    expect(enabled).toContain("已启用");
    expect((enabled.match(/data-plugin-toggle-id=/g) ?? [])).toHaveLength(1);
    const update = renderCard(nifti, {
      installedEntry: installed({ manifest: nifti.manifest, enabled: true }),
      update: { updateAvailable: true, latestVersion: "2.0.0" },
    });
    expect(update).toContain("更新");
    expect((update.match(/data-plugin-toggle-id=/g) ?? [])).toHaveLength(1);
  });
});

describe("hard requirement 2 — built-in Chinese names and purposes override the manifest", () => {
  it("overrides exactly the four built-in plugin ids", () => {
    expect(pluginDisplayName(monitor, "zh-CN")).toBe("后台任务监控");
    expect(pluginDisplayName(nifti, "zh-CN")).toBe("脑影像查看器");
    expect(pluginDisplayName(playwright, "zh-CN")).toBe("浏览器自动化");
    expect(pluginDisplayName(superpowers, "zh-CN")).toBe("开发工作流技能集");
    expect(pluginPurpose(monitor, "zh-CN")).toContain("后台运行");
    expect(pluginPurpose(nifti, "zh-CN")).toContain("只读不改文件");
    expect(pluginPurpose(playwright, "zh-CN")).toContain("打开网页");
    expect(pluginPurpose(superpowers, "zh-CN")).toContain("14 个工程工作流技能");
  });

  it("falls back to manifest copy for any unknown id and still localizes English", () => {
    expect(pluginDisplayName(entry(), "zh-CN")).toBe("Example Preview");
    expect(pluginPurpose(entry(), "zh-CN")).toBe("A plain manifest description.");
    expect(pluginTasks(entry(), "zh-CN")).toEqual([]);
    expect(pluginDisplayName(monitor, "en-US")).toBe("Background task monitor");
    expect(pluginDisplayName(nifti, "en-US")).toBe("Brain image viewer");
  });

  it("never renders the English manifest copy for a built-in on the Chinese card", () => {
    for (const item of [monitor, nifti, playwright, superpowers]) {
      const html = renderCard(item);
      expect(html).not.toContain(item.manifest.displayName);
      expect(html).not.toContain(item.manifest.description);
    }
  });
});

describe("hard requirement 3 — detail has the three fixed sections and folded advanced info", () => {
  it("orders what-it-does, what-it-accesses, advanced, with advanced collapsed by default", () => {
    const html = renderDetail(nifti);
    const does = html.indexOf(zh["marketplace.details.whatItDoes"]);
    const accesses = html.indexOf(zh["marketplace.details.whatItAccesses"]);
    const advanced = html.indexOf("高级信息");
    expect(does).toBeGreaterThan(-1);
    expect(accesses).toBeGreaterThan(does);
    expect(advanced).toBeGreaterThan(accesses);
    const advancedDisclosure = html.slice(html.lastIndexOf("<details", advanced));
    expect(advancedDisclosure).toMatch(/^<details(?![^>]*\bopen\b)/);
  });

  it("explains permissions in plain language and keeps raw codes only in advanced info", () => {
    const html = renderDetail(nifti);
    const advanced = html.indexOf("高级信息");
    const main = html.slice(0, html.lastIndexOf("<details", advanced));
    expect(main).toContain("读取工作区文件");
    expect(main).not.toContain("read:workspace");
    expect(html.slice(advanced)).toContain("read:workspace");
  });

  it("maps every known permission and shows unknown codes without hiding them", () => {
    expect(permissionKeys(["read:workspace", "read:data", "compute:worker", "network", "process:background"])).toEqual([
      "marketplace.permission.readWorkspace",
      "marketplace.permission.readData",
      "marketplace.permission.computeWorker",
      "marketplace.permission.network",
      "marketplace.permission.processBackground",
    ]);
    const custom = entry({
      manifest: manifest({ permissions: ["read:workspace", "future:thing" as never] }),
    });
    const html = renderDetail(custom);
    expect(html).toContain("其他权限：future:thing");
  });

  it("uses distinct upstream branch and upstream commit labels", () => {
    expect(zh["marketplace.details.upstreamBranch"]).toBe("上游分支");
    expect(zh["marketplace.details.upstreamCommit"]).toBe("上游提交");
    expect(zh["marketplace.details.upstreamBranch"]).not.toBe(zh["marketplace.details.upstreamCommit"]);
  });
});

describe("hard requirement 4 — local-code plugins confirm trust before enabling", () => {
  it("asks only for plugins that execute local code", () => {
    expect(shouldConfirmEnable(monitor)).toBe(true);
    expect(shouldConfirmEnable(playwright)).toBe(true);
    expect(shouldConfirmEnable(nifti)).toBe(false);
    expect(shouldConfirmEnable(entry({ executesLocalCode: false, capabilities: ["hooks"] }))).toBe(false);
    expect(shouldConfirmEnable(entry({ executesLocalCode: true, capabilities: [] }))).toBe(true);
  });

  it("reuses the trust copy in a modal with cancel default and a trust action", () => {
    const html = renderToStaticMarkup(
      <PluginTrustDialog
        entry={monitor}
        locale="zh-CN"
        t={t("zh-CN")}
        cancelRef={{ current: null }}
        onCancel={noop}
        onConfirm={noop}
      />,
    );
    expect(html).toContain("启用前确认");
    expect(html).toContain("后台任务监控");
    expect(html).toContain("读取工作区文件");
    expect(html).toContain("后台运行并汇报");
    expect(html).toContain("插件将在本机运行代码");
    expect(html).toContain("取消");
    expect(html).toContain("信任启用");
  });

  it("closes on Escape and returns focus to the trigger or its replacement", () => {
    expect(trustDialogKeyAction("Escape")).toBe("close");
    expect(trustDialogKeyAction("Esc")).toBe("close");
    expect(trustDialogKeyAction("Tab")).toBeNull();
    const trigger = { isConnected: true, tabIndex: 0 } as HTMLElement;
    const replacement = { isConnected: true, tabIndex: 0, dataset: { pluginTrustTriggerId: "p1" } } as unknown as HTMLElement;
    expect(findPluginTrustReturnFocus(trigger, "p1", [])).toBe(trigger);
    expect(findPluginTrustReturnFocus(null, "p1", [replacement])).toBe(replacement);
    expect(findPluginTrustReturnFocus(null, "p2", [replacement])).toBeNull();
  });

  it("wires the confirmation into the enable path before any setEnabled call", () => {
    const text = source("../components/plugins/PluginMarketplace.tsx");
    expect(text).toContain("PluginTrustDialog");
    expect(text).toContain("shouldConfirmEnable");
    expect(text).toContain("data-plugin-trust-trigger-id");
    expect(text).toContain("trustDialogKeyAction");
    expect(text.indexOf("setTrustPrompt")).toBeLessThan(text.lastIndexOf("api.plugins.setEnabled"));
    // Escape from the confirmation must not also close the detail underneath.
    const hook = source("../components/plugins/useMarketplaceDialog.ts");
    expect(hook).toContain("blockedRef.current");
    expect(hook).toContain("if (blockedRef.current) return;");
    expect(text).toContain("useMarketplaceDialog(selectedPluginId, closePluginDetails, overlayOpen)");
  });
});

describe("hard requirement 5 — marketplace and settings report the same installed state", () => {
  it("derives the status from one shared helper in both places", () => {
    const enabled = installed({ enabled: true });
    const disabled = installed({ enabled: false });
    const incompatible = installed({
      enabled: false,
      compatibility: { ...installed().compatibility!, compatible: false, status: "incompatible" },
    });
    expect(pluginViewStatus(nifti, enabled)).toBe("enabled");
    expect(installedPluginViewStatus(enabled)).toBe("enabled");
    expect(pluginViewStatus(nifti, disabled)).toBe("disabled");
    expect(installedPluginViewStatus(disabled)).toBe("disabled");
    expect(pluginViewStatus(nifti, incompatible)).toBe("incompatible");
    expect(installedPluginViewStatus(incompatible)).toBe("incompatible");
    expect(statusLabelKey(pluginViewStatus(nifti, enabled))).toBe(statusLabelKey(installedPluginViewStatus(enabled)));
    // A failed external tool is a health state, not a different install state;
    // both surfaces must still agree on it.
    expect(pluginViewStatus(nifti, enabled, { state: "failed" })).toBe("runtime-failed");
    expect(installedPluginViewStatus(enabled, true)).toBe("runtime-failed");
    expect(statusLabelKey(installedPluginViewStatus(enabled, true))).toBe("marketplace.status.runtimeFailed");
  });

  it("detects a fully failed runtime without treating a partial failure as failed", () => {
    expect(pluginRuntimeFailed({ servers: [{ pluginId: "p1", state: "failed" }] }, "p1")).toBe(true);
    expect(pluginRuntimeFailed({ servers: [{ pluginId: "p1", state: "failed" }, { pluginId: "p1", state: "ready" }] }, "p1")).toBe(false);
    expect(pluginRuntimeFailed({ servers: [{ pluginId: "p2", state: "failed" }] }, "p1")).toBe(false);
    expect(pluginRuntimeFailed(null, "p1")).toBe(false);
  });

  it("announces that the change takes effect in new conversations", () => {
    expect(zh["marketplace.enabledNotice"]).toBe("新对话生效");
    expect(en["marketplace.enabledNotice"]).toMatch(/new conversations/i);
    const text = source("../components/plugins/PluginMarketplace.tsx");
    expect(text).toContain('aria-live="polite"');
    expect(text).toContain("marketplace.enabledNotice");
  });

  it("makes settings a read-only mirror with a manage link and no second toggle", () => {
    const text = source("../components/settings/SettingsDialog.tsx");
    expect(text).not.toContain(".setEnabled(");
    expect(text).toContain("marketplace.manage");
    expect(text).toContain("updateMarketplaceLocation");
    expect(text).toContain("installedPluginViewStatus");
    expect(text).toContain("pluginRuntimeFailed");
    expect(text).toContain("api.mcpRuntime.status");
  });
});

describe("hard requirement 6 — loading, failure and empty states reuse the settings state strip", () => {
  it("renders one message plus one action with roles from the shared component", () => {
    const loading = renderToStaticMarkup(
      <SettingsSectionState status="loading" message="正在加载插件列表…" retryLabel="重试" onRetry={noop} />,
    );
    expect(loading).toContain('role="status"');
    expect(loading).toContain("正在加载插件列表…");
    expect(loading).toContain("重试");
    expect(loading).toContain('aria-disabled="true"');

    const error = renderToStaticMarkup(
      <SettingsSectionState
        status="error"
        message="列表暂时加载不出来。"
        detail="500 boom"
        retryLabel="重试"
        onRetry={noop}
      />,
    );
    expect(error).toContain('role="alert"');
    expect(error).toContain("settings-section-state__technical");
    expect(error).toContain("<code>500 boom</code>");
    expect(error).not.toContain("<span>500 boom</span>");
  });

  it("uses the same strip for the empty catalogue state", () => {
    const empty = renderToStaticMarkup(
      <SettingsSectionState status="empty" message="没有符合条件的插件。" retryLabel="重置筛选" onRetry={noop} />,
    );
    expect(empty).toContain('role="status"');
    expect(empty).toContain("没有符合条件的插件。");
    expect(empty).toContain("重置筛选");
  });

  it("renders the marketplace load/error/empty states through that component", () => {
    const text = source("../components/plugins/PluginMarketplace.tsx");
    expect(text).toContain("SettingsSectionState");
    expect(text).toContain('status="loading"');
    expect(text).toContain('status="error"');
    expect(text).toContain('status="empty"');
    expect(text).not.toContain('<span>{error}</span>');
  });
});

describe("hard requirement 7 — capability filters", () => {
  it("offers the five plain-language capability options", () => {
    expect(PLUGIN_CAPABILITY_FILTERS).toEqual(["all", "skills", "mcp", "hooks", "runtime-tools", "previewer"]);
    expect(zh["marketplace.capability.skills"]).toBe("技能");
    expect(zh["marketplace.capability.mcp"]).toBe("外部工具");
    expect(zh["marketplace.capability.hooks"]).toBe("自动触发");
    expect(zh["marketplace.capability.runtime-tools"]).toBe("运行工具");
    expect(zh["marketplace.capability.previewer"]).toBe("文件预览");
  });

  it("matches a plugin by its real capability or previewer kind", () => {
    expect(matchesPluginCapability(nifti, "previewer")).toBe(true);
    expect(matchesPluginCapability(nifti, "mcp")).toBe(false);
    expect(matchesPluginCapability(playwright, "mcp")).toBe(true);
    expect(matchesPluginCapability(superpowers, "skills")).toBe(true);
    expect(matchesPluginCapability(monitor, "runtime-tools")).toBe(true);
    expect(matchesPluginCapability(monitor, "all")).toBe(true);
    expect(pluginCapabilityTags(nifti)).toContain("previewer");
  });
});

describe("hard requirement 8 — zh/en parity and jargon-free plugin copy", () => {
  const pluginKeys = Object.keys(zh).filter(
    (key) => key.startsWith("marketplace.") || key.startsWith("settings.plugins."),
  );

  it("defines every plugin-page key in both languages", () => {
    for (const key of pluginKeys) expect(en[key], key).toBeDefined();
    expect(new Set(pluginKeys)).toEqual(new Set(Object.keys(en).filter(
      (key) => key.startsWith("marketplace.") || key.startsWith("settings.plugins."),
    )));
  });

  it("keeps user-facing plugin copy free of engineering jargon", () => {
    const banned = /\bMCP\b|\bMCPs\b|\bHook\b|\bHooks\b|宿主进程|manifest/i;
    for (const locale of ["zh-CN", "en-US"] as const) {
      const offenders = pluginKeys.filter((key) => banned.test(messages[locale][key] ?? ""));
      expect(offenders, locale).toEqual([]);
    }
    for (const locale of ["zh-CN", "en-US"] as const) {
      for (const override of [
        pluginDisplayName(monitor, locale),
        pluginPurpose(monitor, locale),
        pluginDisplayName(playwright, locale),
        pluginPurpose(playwright, locale),
      ]) {
        expect(override).not.toMatch(banned);
      }
    }
  });

  it("keeps the required trust phrase without the old question ending", () => {
    expect(zh["marketplace.executionTrustConfirm"]).toContain("在本机运行代码");
    expect(zh["marketplace.executionTrustConfirm"]).not.toContain("是否继续");
    expect(zh["marketplace.executionTrustConfirm"]).not.toContain("宿主进程");
  });
});

describe("spec extras — search, sorting, task examples and developer-facing ordering", () => {
  it("matches Chinese override names and tasks in search", () => {
    expect(pluginSearchText(nifti).join(" ")).toContain("脑影像查看器");
    expect(pluginSearchText(nifti).join(" ")).toContain("中央层面切片");
    expect(pluginSearchText(monitor).join(" ")).toContain("后台任务监控");
  });

  it("lists the fourth built-in plugin on the plugin page and matches Chinese search", () => {
    expect(categoryForMarketplaceEntry(superpowers)).toBe("plugins");
    expect(matchesMarketplaceQuery(nifti, "脑影像")).toBe(true);
    expect(matchesMarketplaceQuery(playwright, "浏览器")).toBe(true);
    expect(matchesMarketplaceQuery(nifti, "atlas")).toBe(false);
  });

  it("keeps the core brain-image preview ahead of developer-facing plugins", () => {
    const sorted = sortPluginEntries([superpowers, playwright, monitor, nifti]);
    expect(sorted[0]?.manifest.id).toBe("org.brainpilot.nifti-viewer");
    expect(sorted[sorted.length - 1]?.manifest.id === "org.brainpilot.nifti-viewer").toBe(false);
  });

  it("provides the per-plugin task examples from the spec", () => {
    expect(pluginTasks(monitor, "zh-CN")).toContain("中途查看后台任务的输出");
    expect(pluginTasks(nifti, "zh-CN")).toContain("查看影像的基本信息（维度、分辨率等）");
    expect(pluginTasks(playwright, "zh-CN")).toContain("让智能体打开文献网页并截图存档");
    expect(pluginTasks(superpowers, "zh-CN")[0]).toContain("规划—执行—验证");
  });

  it("exposes one action per status, including the enabled state", () => {
    expect(pluginPrimaryAction(nifti, undefined)).toBe("install");
    expect(pluginPrimaryAction(nifti, installed({ enabled: false }))).toBe("enable");
    expect(pluginPrimaryAction(nifti, installed({ enabled: true }))).toBe("enabled");
    expect(pluginPrimaryAction(nifti, installed({ enabled: true }), { updateAvailable: true } as never)).toBe("update");
    expect(pluginCapabilityTags(monitor)).toContain("runtime-tools" as PluginMarketCapability | "previewer");
  });
});
