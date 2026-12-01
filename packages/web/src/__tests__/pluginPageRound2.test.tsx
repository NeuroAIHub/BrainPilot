import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { InstalledPlugin, MarketplaceEntry, PluginManifest } from "@brainpilot/plugin-sdk";
import { messages } from "../i18n/messages";
import { translate } from "../i18n/translate";
import type { Locale } from "../i18n/types";
import { PluginCardView } from "../components/plugins/PluginCardView";
import { PluginDetailView } from "../components/plugins/PluginDetailView";
import { PluginUninstallDialog } from "../components/plugins/PluginUninstallDialog";
import {
  enabledPluginCount,
  findPluginUninstallReturnFocus,
  installedPluginViewStatus,
  pluginEnvironmentLabelKey,
  pluginRequirementText,
  pluginRuntimeRequirements,
  pluginViewStatus,
  trustDialogKeyAction,
} from "../components/plugins/pluginCatalog";

const zh = messages["zh-CN"];
const en = messages["en-US"];
const t = (locale: Locale) => (key: string, vars?: Record<string, string | number>) =>
  translate(locale, key, vars);
const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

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

const nifti = entry({
  manifest: manifest({
    id: "org.brainpilot.nifti-viewer",
    displayName: "Neuroscience Data Viewer",
    description: "Read-only NIfTI preview.",
    kind: "previewer",
    permissions: ["read:workspace"],
    environments: ["local", "cloud", "browser"],
  }),
});
const monitor = entry({
  manifest: manifest({
    id: "org.brainpilot.monitor",
    displayName: "Monitor",
    description: "Run bounded background commands.",
    kind: undefined,
    permissions: ["read:workspace", "process:background"],
    environments: ["local"],
  }),
  requirements: ["Local deployment", "Linux or macOS (Windows experimental)", "Background process permission"],
  capabilities: ["runtime-tools"],
  executesLocalCode: true,
});
const playwright = entry({
  manifest: manifest({
    id: "org.brainpilot.playwright-mcp",
    displayName: "Playwright Browser Automation",
    description: "Browser automation tools.",
    permissions: ["read:workspace", "read:data", "compute:worker", "network"],
    environments: ["local"],
  }),
  requirements: [
    "Local deployment",
    "Node.js 18+ and npx",
    "Downloads the pinned npm package on first use",
    "A Chrome/Chromium executable or BRAINPILOT_PLAYWRIGHT_EXECUTABLE_PATH",
  ],
  capabilities: ["mcp"],
  executesLocalCode: true,
});
const superpowers = entry({
  manifest: manifest({
    id: "external.superpowers",
    displayName: "Superpowers",
    description: "Engineering workflow skills.",
    permissions: ["read:workspace", "compute:worker"],
    environments: ["local"],
  }),
  requirements: [
    "Local deployment",
    "Runs a trusted Pi TypeScript extension",
    "Git; Bash and Node.js are used by optional workflows",
  ],
  capabilities: ["skills"],
  executesLocalCode: true,
});
const unknown = entry({
  manifest: manifest({
    id: "org.example.remote",
    displayName: "Remote Plugin",
    description: "A plugin from another source.",
    kind: "ui-panel",
    permissions: ["future:thing" as never],
    environments: ["edge" as never],
  }),
  requirements: ["Requires a private network"],
});

const noop = () => undefined;

function renderCard(item: MarketplaceEntry, installedEntry?: InstalledPlugin): string {
  return renderToStaticMarkup(
    <PluginCardView
      entry={item}
      installed={installedEntry}
      locale="zh-CN"
      t={t("zh-CN")}
      busy={false}
      onOpenDetails={noop}
      onInstall={noop}
      onUpdate={noop}
      onToggle={noop}
    />,
  );
}

function renderDetail(
  item: MarketplaceEntry,
  options: {
    installedEntry?: InstalledPlugin;
    update?: { releaseNotes?: string; previousVersion?: string; updateAvailable?: boolean };
  } = {},
): string {
  return renderToStaticMarkup(
    <PluginDetailView
      entry={item}
      installed={options.installedEntry}
      update={options.update}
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

describe("round 2 — one installed snapshot drives cards, summary and settings", () => {
  it("derives market card state, enabled count and settings state from the same snapshot", () => {
    const snapshot: InstalledPlugin[] = [
      installed({ manifest: nifti.manifest, enabled: true }),
      installed({ manifest: playwright.manifest, enabled: true }),
      installed({
        manifest: monitor.manifest,
        enabled: true,
        compatibility: { ...installed().compatibility!, compatible: false, status: "incompatible" },
      }),
      installed({ manifest: superpowers.manifest, enabled: false }),
    ];
    const runtimeFailed = (pluginId: string) => pluginId === playwright.manifest.id;
    const entries = [nifti, playwright, monitor, superpowers];
    const cardStatuses = entries.map((item) => pluginViewStatus(
      item,
      snapshot.find((candidate) => candidate.manifest.id === item.manifest.id),
      { state: runtimeFailed(item.manifest.id) ? "failed" : "ready" },
    ));
    const settingsStatuses = snapshot.map((plugin) =>
      installedPluginViewStatus(plugin, runtimeFailed(plugin.manifest.id)));
    const count = enabledPluginCount(snapshot, runtimeFailed);

    expect(cardStatuses).toEqual(["enabled", "runtime-failed", "incompatible", "disabled"]);
    expect(settingsStatuses).toEqual(cardStatuses);
    expect(count).toBe(cardStatuses.filter((status) => status === "enabled").length);
    expect(count).toBe(settingsStatuses.filter((status) => status === "enabled").length);
    expect(count).toBe(1);

    const html = renderCard(nifti, snapshot[0]);
    expect(html).toContain("已启用");
    expect(html).not.toContain("未启用");
  });

  it("makes the marketplace summary use the shared enabled count rather than the raw flag", () => {
    const text = source("../components/plugins/PluginMarketplace.tsx");
    expect(text).toContain("enabledPluginCount(installed");
    expect(text).not.toContain(".filter((entry) => entry.enabled).length");
    expect(text).toContain("pluginRuntimeFailed(mcpStatus");
  });
});

describe("round 2 — advanced information explains technical identifiers in Chinese", () => {
  it("localizes runtime requirements for all four built-ins and falls back per item", () => {
    expect(pluginRuntimeRequirements(monitor, "zh-CN")).toEqual([
      "在本机运行",
      "支持 Linux 或 macOS（Windows 为实验性支持）",
      "需要后台运行权限",
    ]);
    expect(pluginRuntimeRequirements(playwright, "zh-CN")).toEqual([
      "在本机运行",
      "需要 Node.js 18+ 和 npx",
      "首次使用时会下载固定版本的 npm 包",
      "需要 Chrome/Chromium 可执行文件，或设置环境变量 BRAINPILOT_PLAYWRIGHT_EXECUTABLE_PATH",
    ]);
    expect(pluginRuntimeRequirements(superpowers, "zh-CN")).toEqual([
      "在本机运行",
      "会运行受信任的 Pi TypeScript 扩展",
      "部分工作流会用到 Git、Bash 和 Node.js",
    ]);
    for (const item of [nifti, monitor, playwright, superpowers]) {
      expect(pluginRequirementText(item, "Local deployment", "zh-CN")).toBe("在本机运行");
    }
    expect(pluginRequirementText(unknown, "Requires a private network", "zh-CN")).toBe("Requires a private network");
    // English keeps the publisher's original text.
    expect(pluginRuntimeRequirements(playwright, "en-US")).toEqual(playwright.requirements);
  });

  it("adds plain-language meanings next to environment and permission codes", () => {
    expect(pluginEnvironmentLabelKey("local")).toBe("marketplace.environment.local");
    expect(pluginEnvironmentLabelKey("cloud")).toBe("marketplace.environment.cloud");
    expect(pluginEnvironmentLabelKey("browser")).toBe("marketplace.environment.browser");
    expect(pluginEnvironmentLabelKey("edge")).toBeUndefined();
    expect(zh["marketplace.environment.local"]).toBe("本机部署");
    expect(en["marketplace.environment.local"]).toBe("Local deployment");
  });

  it("renders the Chinese requirements and code meanings inside advanced information", () => {
    const html = renderDetail(playwright);
    const advanced = html.slice(html.indexOf("高级信息"));
    expect(advanced).toContain("在本机运行");
    expect(advanced).toContain("需要 Node.js 18+ 和 npx");
    expect(advanced).toContain("首次使用时会下载固定版本的 npm 包");
    expect(advanced).not.toContain("Downloads the pinned npm package on first use");
    expect(advanced).toContain("local");
    expect(advanced).toContain("本机部署");
    expect(advanced).toContain("read:workspace");
    expect(advanced).toContain("读取工作区文件");
    expect(advanced).toContain("network");
    expect(advanced).toContain("访问网络");
  });

  it("keeps a manifest requirement it cannot translate and marks release notes as original text", () => {
    const unknownHtml = renderDetail(unknown);
    expect(unknownHtml).toContain("Requires a private network");
    expect(unknownHtml).toContain("edge");

    const html = renderDetail(playwright, {
      update: { releaseNotes: "Pins the upstream browser build." },
    });
    const advanced = html.slice(html.indexOf("高级信息"));
    expect(advanced).toContain("Pins the upstream browser build.");
    expect(advanced).toContain("（原文）");
  });
});

describe("round 2 — uninstall uses the same modal pattern as trust", () => {
  it("renders a modal with the plugin name, consequences, cancel and confirm", () => {
    const html = renderToStaticMarkup(
      <PluginUninstallDialog
        entry={nifti}
        locale="zh-CN"
        t={t("zh-CN")}
        cancelRef={{ current: null }}
        onCancel={noop}
        onConfirm={noop}
      />,
    );
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("卸载插件");
    expect(html).toContain("脑影像查看器");
    expect(html).toContain("删除插件文件和启用状态");
    expect(html).toContain("卸载后无法恢复");
    expect(html).toContain("取消");
    expect(html).toContain("卸载");
    expect(html).toContain("plugin-trust-dialog");
  });

  it("replaces window.confirm, traps Escape and restores focus to the uninstall trigger", () => {
    const marketplace = source("../components/plugins/PluginMarketplace.tsx");
    expect(marketplace).not.toContain("window.confirm");
    expect(marketplace).toContain("PluginUninstallDialog");
    expect(marketplace).toContain("uninstallPrompt");
    expect(marketplace).toContain("findPluginUninstallReturnFocus");
    expect(marketplace).toContain("stopImmediatePropagation");
    expect(marketplace).toContain("overlayOpen");
    expect(source("../components/plugins/PluginDetailView.tsx")).toContain("data-plugin-uninstall-trigger-id");

    expect(trustDialogKeyAction("Escape")).toBe("close");
    const trigger = { isConnected: true, tabIndex: 0 } as HTMLElement;
    const replacement = {
      isConnected: true,
      tabIndex: 0,
      dataset: { pluginUninstallTriggerId: "plugin-a" },
    } as unknown as HTMLElement;
    const fallback = {
      isConnected: true,
      tabIndex: 0,
      dataset: { pluginToggleId: "plugin-a" },
    } as unknown as HTMLElement;
    expect(findPluginUninstallReturnFocus(trigger, "plugin-a", [])).toBe(trigger);
    expect(findPluginUninstallReturnFocus(null, "plugin-a", [replacement])).toBe(replacement);
    expect(findPluginUninstallReturnFocus(null, "plugin-a", [fallback])).toBe(fallback);
    expect(findPluginUninstallReturnFocus(null, "plugin-b", [replacement, fallback])).toBeNull();
  });
});

describe("round 2 — preview host, settings row and copy", () => {
  it("localizes preview-host loading and failure copy in both languages", () => {
    expect(zh["files.preview.pluginLoading"]).toContain("正在加载");
    expect(en["files.preview.pluginLoading"]).toBe("Loading preview plugin...");
    expect(zh["files.preview.pluginReading"]).toContain("正在读取");
    expect(en["files.preview.pluginReading"]).toBe("Reading file...");
    expect(zh["files.preview.pluginTimeout"]).toBe("预览插件超时");
    expect(en["files.preview.pluginFailed"]).toContain("failed to load");
    expect(zh["files.preview.pluginMissingMember"]).toContain("{member}");
    expect(zh["files.preview.pluginTooLarge"]).toContain("50 MiB");

    const host = source("../components/files/PluginPreviewHost.tsx");
    expect(host).toContain("useT");
    expect(host).toContain("files.preview.pluginLoading");
    expect(host).toContain("files.preview.pluginReading");
    expect(host).toContain("files.preview.pluginFailed");
    expect(host).not.toContain("Loading plugin…");
    expect(host).not.toContain("Reading file…");
    expect(host).not.toContain("Plugin did not become ready in time.");
    expect(host).not.toContain("This whole-file preview exceeds the 50 MiB host limit.");
  });

  it("keeps the settings installed row to status only and moves the range into the detail", () => {
    const settings = source("../components/settings/SettingsDialog.tsx");
    expect(settings).not.toContain("marketplace.requiresBrainPilot");
    const html = renderDetail(playwright);
    expect(html).toContain("需要 BrainPilot");
    expect(html).toContain("&gt;=0.2.0 &lt;0.3.0");
    expect(html).toContain("兼容范围");
  });
});
