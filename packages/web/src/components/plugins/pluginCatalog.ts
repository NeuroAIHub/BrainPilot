/**
 * Presentation model for the plugin catalogue.
 *
 * The store keeps the manifest (English, publisher-facing) as the source of
 * truth. This module is the only place that turns it into what a researcher
 * sees: the four built-in plugins get a localized name, purpose and task
 * examples keyed by plugin id, and every other plugin falls back to its
 * manifest copy. Keeping the rules here (rather than inside JSX) makes the
 * card, the detail dialog and the Settings mirror use exactly the same state.
 */
import type {
  InstalledPlugin,
  MarketplaceEntry,
  PluginManifest,
  PluginMarketCapability,
} from "@brainpilot/plugin-sdk";
import type { Locale } from "../../i18n/types";

export type PluginCapabilityTag = PluginMarketCapability | "previewer";
export type PluginCapabilityFilter = "all" | PluginCapabilityTag;
export type PluginViewStatus = "not-installed" | "disabled" | "enabled" | "incompatible" | "runtime-failed";
export type PluginPrimaryAction = "install" | "enable" | "enabled" | "update";
export type PluginRuntimeSummary = { state: "ready" | "degraded" | "failed"; errors: string[] };

/** Sidebar order: the researcher-facing preview first, developer tools last. */
const PLUGIN_ORDER = [
  "org.brainpilot.nifti-viewer",
  "org.brainpilot.monitor",
  "org.brainpilot.playwright-mcp",
  "external.superpowers",
] as const;

export const PLUGIN_CAPABILITY_FILTERS: readonly PluginCapabilityFilter[] = [
  "all",
  "skills",
  "mcp",
  "hooks",
  "runtime-tools",
  "previewer",
];

const CAPABILITY_LABEL_KEYS: Record<PluginCapabilityTag | "all", string> = {
  all: "marketplace.capabilityFilter.all",
  skills: "marketplace.capability.skills",
  mcp: "marketplace.capability.mcp",
  hooks: "marketplace.capability.hooks",
  "runtime-tools": "marketplace.capability.runtime-tools",
  previewer: "marketplace.capability.previewer",
};

export function capabilityLabelKey(capability: PluginCapabilityTag | "all"): string {
  return CAPABILITY_LABEL_KEYS[capability];
}

type LocalizedOverride = { name: string; purpose: string; tasks: string[] };

/**
 * Front-end-only display overrides. The manifest on disk is never rewritten,
 * so an id that is absent here (or a plugin installed from elsewhere) simply
 * falls back to manifest.displayName / manifest.description.
 */
export const PLUGIN_OVERRIDES: Readonly<Record<string, Readonly<Record<Locale, LocalizedOverride>>>> = {
  "org.brainpilot.monitor": {
    "zh-CN": {
      name: "后台任务监控",
      purpose: "让智能体在后台运行耗时的数据处理命令，完成后自动汇报结果，你不用一直盯着。",
      tasks: [
        "跑一个长时间的数据处理脚本，完成时收到通知",
        "中途查看后台任务的输出",
      ],
    },
    "en-US": {
      name: "Background task monitor",
      purpose: "Let the assistant run long data-processing commands in the background and report the result when they finish, without watching them.",
      tasks: [
        "Run a long data-processing script and get notified when it finishes",
        "Check the background task output while it is still running",
      ],
    },
  },
  "org.brainpilot.nifti-viewer": {
    "zh-CN": {
      name: "脑影像查看器",
      purpose: "在文件栏直接预览 .nii 脑影像的中央切片和基本信息；只读取，不修改你的文件。",
      tasks: [
        "在文件栏点开 .nii 文件，直接看到中央层面切片",
        "查看影像的基本信息（维度、分辨率等）",
      ],
    },
    "en-US": {
      name: "Brain image viewer",
      purpose: "Preview the central slice and basic information of .nii brain images right in the file panel; it only reads, never changes your files.",
      tasks: [
        "Open a .nii file in the file panel and see its central slice immediately",
        "Check basic image information such as dimensions and resolution",
      ],
    },
  },
  "org.brainpilot.playwright-mcp": {
    "zh-CN": {
      name: "浏览器自动化",
      purpose: "让智能体自动打开网页、点击和截图，用于采集网页公开资料或核对网页内容。",
      tasks: [
        "让智能体打开文献网页并截图存档",
        "自动填写网页表单、抓取公开数据",
      ],
    },
    "en-US": {
      name: "Browser automation",
      purpose: "Let the assistant open web pages, click, and take screenshots to collect public web material or verify page content.",
      tasks: [
        "Open a literature page and archive a screenshot",
        "Fill in a web form and collect public data automatically",
      ],
    },
  },
  "external.superpowers": {
    "zh-CN": {
      name: "开发工作流技能集",
      purpose: "为智能体提供 14 个工程工作流技能（规划、调试、代码评审等），面向进行二次开发的研究者与开发者。",
      tasks: [
        "（面向开发者）让智能体按规划—执行—验证的流程修改 BrainPilot 源码",
      ],
    },
    "en-US": {
      name: "Development workflow skills",
      purpose: "Give the assistant 14 engineering workflow skills (planning, debugging, code review) for researchers and developers extending BrainPilot.",
      tasks: [
        "(For developers) Let the assistant change BrainPilot source through a plan–execute–verify workflow",
      ],
    },
  },
};

/**
 * Runtime requirements are publisher copy in the manifest/release metadata.
 * The four built-ins get a Chinese rendering keyed by id and by the exact
 * original sentence; anything else (or any new sentence) falls back to the
 * original so an unknown plugin is never given invented instructions.
 */
const PLUGIN_REQUIREMENT_OVERRIDES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "org.brainpilot.monitor": {
    "Local deployment": "在本机运行",
    "Linux or macOS (Windows experimental)": "支持 Linux 或 macOS（Windows 为实验性支持）",
    "Background process permission": "需要后台运行权限",
  },
  "org.brainpilot.nifti-viewer": {
    "Local deployment": "在本机运行",
  },
  "org.brainpilot.playwright-mcp": {
    "Local deployment": "在本机运行",
    "Node.js 18+ and npx": "需要 Node.js 18+ 和 npx",
    "Downloads the pinned npm package on first use": "首次使用时会下载固定版本的 npm 包",
    "A Chrome/Chromium executable or BRAINPILOT_PLAYWRIGHT_EXECUTABLE_PATH":
      "需要 Chrome/Chromium 可执行文件，或设置环境变量 BRAINPILOT_PLAYWRIGHT_EXECUTABLE_PATH",
  },
  "external.superpowers": {
    "Local deployment": "在本机运行",
    "Runs a trusted Pi TypeScript extension": "会运行受信任的 Pi TypeScript 扩展",
    "Git; Bash and Node.js are used by optional workflows": "部分工作流会用到 Git、Bash 和 Node.js",
  },
};

const ENVIRONMENT_LABEL_KEYS: Readonly<Record<string, string>> = {
  local: "marketplace.environment.local",
  cloud: "marketplace.environment.cloud",
  browser: "marketplace.environment.browser",
};

const PERMISSION_KEYS: Record<string, string> = {
  "read:workspace": "marketplace.permission.readWorkspace",
  "read:data": "marketplace.permission.readData",
  "compute:worker": "marketplace.permission.computeWorker",
  "compute:container": "marketplace.permission.computeWorker",
  network: "marketplace.permission.network",
  "process:background": "marketplace.permission.processBackground",
};

type ManifestCarrier = { manifest: Pick<PluginManifest, "id" | "displayName" | "description" | "kind" | "contributes"> };

function manifestOf(entry: ManifestCarrier): ManifestCarrier["manifest"] {
  return entry.manifest;
}

export function pluginOverride(id: string, locale: Locale): LocalizedOverride | undefined {
  return PLUGIN_OVERRIDES[id]?.[locale];
}

export function pluginDisplayName(entry: ManifestCarrier, locale: Locale): string {
  return pluginOverride(manifestOf(entry).id, locale)?.name ?? manifestOf(entry).displayName;
}

export function pluginPurpose(entry: ManifestCarrier, locale: Locale): string {
  return pluginOverride(manifestOf(entry).id, locale)?.purpose ?? manifestOf(entry).description;
}

export function pluginTasks(entry: ManifestCarrier, locale: Locale): string[] {
  return pluginOverride(manifestOf(entry).id, locale)?.tasks ?? [];
}

/** Chinese runtime requirement by plugin id; unknown ids/sentences fall back. */
export function pluginRequirementText(
  entry: ManifestCarrier,
  requirement: string,
  locale: Locale,
): string {
  if (locale !== "zh-CN") return requirement;
  return PLUGIN_REQUIREMENT_OVERRIDES[manifestOf(entry).id]?.[requirement] ?? requirement;
}

export function pluginRuntimeRequirements(
  entry: ManifestCarrier & Pick<MarketplaceEntry, "requirements">,
  locale: Locale,
): string[] {
  return (entry.requirements ?? []).map((requirement) => pluginRequirementText(entry, requirement, locale));
}

/** Plain-language key for an environment code; unknown codes render verbatim. */
export function pluginEnvironmentLabelKey(environment: string): string | undefined {
  return ENVIRONMENT_LABEL_KEYS[environment];
}

/** Capabilities a card may advertise. Never includes internal protocol names. */
export function pluginCapabilityTags(
  entry: Pick<MarketplaceEntry, "capabilities" | "manifest">,
): PluginCapabilityTag[] {
  const tags: PluginCapabilityTag[] = [];
  for (const capability of entry.capabilities ?? []) {
    if (
      (capability === "skills" || capability === "mcp" || capability === "hooks" || capability === "runtime-tools")
      && !tags.includes(capability)
    ) {
      tags.push(capability);
    }
  }
  // Legacy skill packs only contribute skills; keep them visible as 技能.
  if (!tags.length && entry.manifest.contributes?.skills?.length) tags.push("skills");
  if (entry.manifest.kind === "previewer" && !tags.includes("previewer")) tags.push("previewer");
  return tags;
}

export function matchesPluginCapability(
  entry: Pick<MarketplaceEntry, "capabilities" | "manifest">,
  filter: PluginCapabilityFilter,
): boolean {
  if (filter === "all") return true;
  return pluginCapabilityTags(entry).includes(filter);
}

function compatibilityOf(
  entry: Pick<MarketplaceEntry, "compatibility">,
  installed: Pick<InstalledPlugin, "compatibility"> | undefined,
) {
  return installed?.compatibility ?? entry.compatibility;
}

/**
 * The one status both the catalogue and Settings read. Update availability is
 * deliberately an action ("更新"), not a state, so installing an update never
 * makes Settings and the catalogue disagree about whether the plugin is on.
 * The summary counter below also calls this path: a plugin is counted as
 * enabled only when this function renders "enabled" for it in the same
 * installed snapshot.
 */
function statusForInstalled(
  installed: Pick<InstalledPlugin, "enabled" | "compatibility"> | undefined,
  fallbackCompatibility: Pick<MarketplaceEntry, "compatibility">["compatibility"],
  runtimeFailed: boolean,
): PluginViewStatus {
  if (!installed) return "not-installed";
  if ((installed.compatibility ?? fallbackCompatibility)?.compatible === false) return "incompatible";
  if (installed.enabled && runtimeFailed) return "runtime-failed";
  return installed.enabled ? "enabled" : "disabled";
}

export function pluginViewStatus(
  entry: Pick<MarketplaceEntry, "compatibility">,
  installed: Pick<InstalledPlugin, "enabled" | "compatibility"> | undefined,
  runtime?: { state: "ready" | "degraded" | "failed" } | null,
): PluginViewStatus {
  return statusForInstalled(
    installed,
    compatibilityOf(entry, installed),
    runtime?.state === "failed",
  );
}

export function installedPluginViewStatus(
  plugin: Pick<InstalledPlugin, "enabled" | "compatibility">,
  runtimeFailed = false,
): PluginViewStatus {
  return statusForInstalled(plugin, plugin.compatibility, runtimeFailed);
}

/**
 * Summary counter over the same installed snapshot that feeds the cards and
 * Settings. A compatible, running, enabled plugin is the only state counted.
 */
export function enabledPluginCount(
  installed: readonly Pick<InstalledPlugin, "manifest" | "enabled" | "compatibility">[],
  runtimeFailed: (pluginId: string) => boolean = () => false,
): number {
  return installed.filter((plugin) =>
    installedPluginViewStatus(plugin, runtimeFailed(plugin.manifest.id)) === "enabled").length;
}

/** True when every observed server for this plugin failed to start. */
export function pluginRuntimeFailed(
  status: { servers: readonly { pluginId?: string; state: string }[] } | null | undefined,
  pluginId: string,
): boolean {
  const servers = status?.servers.filter((server) => server.pluginId === pluginId) ?? [];
  return servers.length > 0 && servers.every((server) => server.state === "failed");
}

export function pluginPrimaryAction(
  entry: Pick<MarketplaceEntry, "compatibility">,
  installed: Pick<InstalledPlugin, "enabled" | "compatibility"> | undefined,
  update?: { updateAvailable?: boolean } | null,
): PluginPrimaryAction {
  if (update?.updateAvailable) return "update";
  if (!installed) return "install";
  if (installed.enabled) return "enabled";
  return "enable";
}

export function statusLabelKey(status: PluginViewStatus): string {
  switch (status) {
    case "not-installed":
      return "marketplace.status.notInstalled";
    case "disabled":
      return "marketplace.status.disabled";
    case "enabled":
      return "marketplace.status.enabled";
    case "incompatible":
      return "marketplace.status.incompatible";
    case "runtime-failed":
      return "marketplace.status.runtimeFailed";
  }
}

export function primaryActionLabelKey(action: PluginPrimaryAction): string {
  switch (action) {
    case "install":
      return "marketplace.primary.install";
    case "enable":
      return "marketplace.primary.enable";
    case "enabled":
      return "marketplace.primary.enabled";
    case "update":
      return "marketplace.primary.update";
  }
}

/** The first tab with content, in visual tab order; null when every tab is empty. */
export function firstNonEmptyCategory(counts: Record<string, number | null>): string | null {
  const match = Object.entries(counts).find(([, count]) => typeof count === "number" && count > 0);
  return match?.[0] ?? null;
}

export function isResourceTabDisabled(count: number | null | undefined, ready: boolean): boolean {
  return ready && count === 0;
}

/** Arrow-key navigation skips greyed-out empty tabs. */
export function nextEnabledCategory(
  current: string,
  offset: 1 | -1,
  counts: Record<string, number | null>,
): string {
  const keys = Object.keys(counts);
  if (keys.length === 0) return current;
  const start = keys.indexOf(current);
  for (let step = 1; step <= keys.length; step += 1) {
    const index = ((start + offset * step) % keys.length + keys.length) % keys.length;
    const candidate = keys[index]!;
    if (counts[candidate] !== 0) return candidate;
  }
  return current;
}

/** Plain-language permission keys; unknown codes are returned verbatim. */
export function permissionKeys(permissions: readonly string[] | undefined): string[] {
  return (permissions ?? []).map((code) => PERMISSION_KEYS[code] ?? code);
}

export function isKnownPermissionKey(key: string): boolean {
  return key.startsWith("marketplace.permission.");
}

export function pluginSearchText(entry: ManifestCarrier): string[] {
  const values: string[] = [
    entry.manifest.displayName,
    entry.manifest.description,
    entry.manifest.id,
  ];
  for (const locale of ["zh-CN", "en-US"] as const) {
    const override = pluginOverride(entry.manifest.id, locale);
    if (override) values.push(override.name, override.purpose, ...override.tasks);
  }
  return values;
}

/** Stable priority sort; unknown plugins keep their catalogue order in the middle. */
export function sortPluginEntries<T extends Pick<MarketplaceEntry, "manifest">>(entries: T[]): T[] {
  const priority = (id: string) => {
    const index = PLUGIN_ORDER.indexOf(id as (typeof PLUGIN_ORDER)[number]);
    return index === -1 ? 2 : index;
  };
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => priority(left.entry.manifest.id) - priority(right.entry.manifest.id) || left.index - right.index)
    .map(({ entry }) => entry);
}

export function shouldConfirmEnable(
  entry: Pick<MarketplaceEntry, "executesLocalCode" | "capabilities">,
): boolean {
  return entry.executesLocalCode ?? Boolean(
    entry.capabilities?.some((capability) => capability === "mcp" || capability === "hooks"),
  );
}

export function trustDialogKeyAction(key: string): "close" | null {
  return key === "Escape" || key === "Esc" ? "close" : null;
}

export function findPluginTrustReturnFocus(
  trigger: HTMLElement | null,
  pluginId: string,
  candidates: HTMLElement[],
): HTMLElement | null {
  if (trigger?.isConnected && trigger.tabIndex >= 0) return trigger;
  return candidates.find((candidate) => candidate.dataset.pluginTrustTriggerId === pluginId) ?? null;
}

/** Focus target after the uninstall layer closes (button may be removed by then). */
export function findPluginUninstallReturnFocus(
  trigger: HTMLElement | null,
  pluginId: string,
  candidates: HTMLElement[],
): HTMLElement | null {
  if (trigger?.isConnected && trigger.tabIndex >= 0) return trigger;
  return candidates.find((candidate) => candidate.dataset.pluginUninstallTriggerId === pluginId)
    ?? candidates.find((candidate) => candidate.dataset.pluginToggleId === pluginId)
    ?? null;
}
