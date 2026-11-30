import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { InstalledPlugin, MarketplaceEntry, PluginManifest } from "@brainpilot/plugin-sdk";
import type { DatasetCatalogEntry, DatasetDownloadJob } from "../utils/api";
import { messages } from "../i18n/messages";
import { translate } from "../i18n/translate";
import type { Locale } from "../i18n/types";
import { PluginCardView } from "../components/plugins/PluginCardView";
import { PluginDetailView } from "../components/plugins/PluginDetailView";
import { DatasetRow } from "../components/plugins/DatasetMarketplace";
import {
  InstallationSegmented,
  PluginFilterBar,
  ResourceSummaryBand,
  summaryCountText,
} from "../components/plugins/ResourcePageChrome";
import {
  firstNonEmptyCategory,
  isResourceTabDisabled,
  nextEnabledCategory,
  pluginPurpose,
} from "../components/plugins/pluginCatalog";

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
const t = (locale: Locale) => (key: string, vars?: Record<string, string | number>) =>
  translate(locale, key, vars);
const noop = () => undefined;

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
  }),
});
const superpowers = entry({
  manifest: manifest({
    id: "external.superpowers",
    displayName: "Superpowers",
    description: "Engineering workflow skills.",
    kind: undefined,
  }),
  capabilities: ["skills"],
});

function dataset(overrides: Partial<DatasetCatalogEntry> = {}): DatasetCatalogEntry {
  return {
    id: "public-eeg",
    name: "Public EEG",
    summary: "A public EEG fixture",
    description: "Fixture",
    provider: "Example Provider",
    modalities: ["EEG"],
    size: "1.2 GB",
    license: "CC0",
    access: "direct",
    accessNote: "Public",
    homepage: "https://example.test/dataset",
    downloadAvailable: true,
    ...overrides,
  };
}

function completedJob(): DatasetDownloadJob {
  return {
    id: "job-1",
    datasetId: "public-eeg",
    datasetName: "Public EEG",
    status: "completed",
    targetDir: "/data/public-eeg",
    startedAt: "2026-08-17T00:00:00.000Z",
    finishedAt: "2026-08-17T00:01:00.000Z",
  };
}

function renderCard(item: MarketplaceEntry, installedEntry?: InstalledPlugin, update?: { updateAvailable: boolean }) {
  return renderToStaticMarkup(
    <PluginCardView
      entry={item}
      installed={installedEntry}
      update={update}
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

describe("resource page 13a — compact inventory band never turns a failure into zero", () => {
  it("renders em dashes for both counters on failure and keeps the retry strip", () => {
    const html = renderToStaticMarkup(
      <ResourceSummaryBand installed={0} enabled={0} failed t={t("zh-CN")} />,
    );
    expect(html).toContain("已安装");
    expect(html).toContain("已启用");
    expect(html).toContain("—");
    expect(html).not.toContain("0");
    expect(summaryCountText(0, true)).toBe("—");
    expect(summaryCountText(0, false)).toBe("0");
    expect(summaryCountText(null, false)).toBe("…");

    const marketplace = source("../components/plugins/PluginMarketplace.tsx");
    expect(marketplace).toContain("ResourceSummaryBand");
    expect(marketplace).toContain("failed={Boolean(failure)}");
    expect(marketplace).toContain('status="error"');
    expect(marketplace).toContain("marketplace.retry");
  });
});

describe("resource page 13a — one filter row with a dropdown and a three-way segmented control", () => {
  it("renders the capability choice as one dropdown whose default is 全部, plus search and filters", () => {
    const html = renderToStaticMarkup(
      <PluginFilterBar
        capabilityFilter="all"
        installationFilter="all"
        query=""
        t={t("zh-CN")}
        onCapabilityFilterChange={noop}
        onInstallationFilterChange={noop}
        onQueryChange={noop}
      />,
    );
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain("全部");
    expect(html).toContain('type="search"');
    expect(html).toContain("已安装");
    expect(html).toContain("有更新");
    expect(html).not.toContain("项结果");
    expect(html).not.toContain("plugin-market__capability-filters");
    expect(html).not.toContain("plugin-market__install-filters");

    const segmented = renderToStaticMarkup(
      <InstallationSegmented
        value="all"
        t={t("zh-CN")}
        onChange={noop}
      />,
    );
    expect(segmented).toContain("全部");
    expect(segmented).toContain("已安装");
    expect(segmented).toContain("有更新");
  });
});

describe("resource page 13a — cards expose exactly one stateful action", () => {
  it("uses the primary button for install, enable, enabled and update, with no status pill", () => {
    const install = renderCard(nifti);
    expect(install).toContain("安装");
    expect(install).not.toContain("plugin-card__state");
    expect((install.match(/data-plugin-toggle-id=/g) ?? [])).toHaveLength(1);

    const enable = renderCard(nifti, installed({ manifest: nifti.manifest }));
    expect(enable).toContain("启用");
    expect(enable).not.toContain("plugin-card__state");

    const enabled = renderCard(nifti, installed({ manifest: nifti.manifest, enabled: true }));
    expect(enabled).toContain("已启用");
    expect(enabled).not.toContain("plugin-card__state");
    expect(enabled).toContain('aria-pressed="true"');
    expect(enabled).toContain('title="停用"');
    expect(enabled).toContain('aria-label="停用"');

    const update = renderCard(
      nifti,
      installed({ manifest: nifti.manifest, enabled: true }),
      { updateAvailable: true },
    );
    expect(update).toContain("更新");
    expect((update.match(/data-plugin-toggle-id=/g) ?? [])).toHaveLength(1);
  });
});

describe("resource page 13a — empty tabs stay visible, greyed out and skipped", () => {
  it("disables zero-count tabs, labels them 暂无内容 and falls back to the first non-empty tab", () => {
    expect(firstNonEmptyCategory({ skills: 0, knowledge: 0, datasets: 48, plugins: 4 })).toBe("datasets");
    expect(firstNonEmptyCategory({ skills: 0, knowledge: 0, datasets: 0, plugins: 0 })).toBeNull();
    expect(isResourceTabDisabled(0, true)).toBe(true);
    expect(isResourceTabDisabled(0, false)).toBe(false);
    expect(isResourceTabDisabled(null, true)).toBe(false);
    expect(nextEnabledCategory("datasets", 1, { skills: 0, knowledge: 0, datasets: 48, plugins: 4 })).toBe("plugins");
    expect(nextEnabledCategory("plugins", 1, { skills: 0, knowledge: 0, datasets: 48, plugins: 4 })).toBe("datasets");

    const marketplace = source("../components/plugins/PluginMarketplace.tsx");
    expect(marketplace).toContain("disabled={tabDisabled}");
    expect(marketplace).toContain("marketplace.emptyTab");
    expect(marketplace).toContain("firstNonEmptyCategory");
  });
});

describe("resource page 13a/r2 — equal-height two-column card grid", () => {
  it("uses two minmax(360px, 1fr) columns, stretches every card and retires the 320px auto-fill grid", () => {
    const css = source("../styles/global.css");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(360px, 1fr))");
    expect(css).toContain("grid-auto-rows: 1fr");
    expect(css).toContain("align-items: stretch");
    expect(css).not.toContain("repeat(auto-fill, minmax(320px, 1fr))");
    expect(css).not.toContain("repeat(auto-fill, minmax(300px, 1fr))");
  });
});

describe("resource page 13a — verification meaning moves to the detail subtitle", () => {
  it("keeps only an explained shield on the card and removes the detail badge", () => {
    const card = renderCard(nifti);
    expect(card).toContain('title="官方认证"');
    expect(card).toContain('aria-label="官方认证"');
    expect(card).not.toContain("plugin-card__verified-badge");

    const detail = renderToStaticMarkup(
      <PluginDetailView
        entry={nifti}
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
    expect(detail).not.toContain("plugin-detail__verified");
    expect(detail).toContain("官方认证");
    expect(detail).toContain("plugin-detail__subtitle");
  });
});

describe("resource page 13a — researcher-facing superpowers copy", () => {
  it("describes the engineering workflow skills without the discouraging secondary-developer phrasing", () => {
    expect(pluginPurpose(superpowers, "zh-CN")).toContain("14 个工程工作流技能");
    expect(pluginPurpose(superpowers, "zh-CN")).not.toContain("二次开发 BrainPilot 的用户");
    expect(pluginPurpose(superpowers, "en-US")).not.toContain("people extending BrainPilot itself");
    expect(pluginPurpose(superpowers, "en-US")).toContain("14 engineering workflow skills");
  });
});

describe("resource page 13a — the ecosystem eyebrow leaves the first screen", () => {
  it("no longer renders the uppercase eyebrow above the page title", () => {
    const marketplace = source("../components/plugins/PluginMarketplace.tsx");
    expect(marketplace).not.toContain("marketplace.eyebrow");
  });
});

describe("resource page 13a — dataset rows show name, size, source, local state and one action", () => {
  it("renders a compact row with exactly one download/downloaded action", () => {
    const row = renderToStaticMarkup(
      <DatasetRow
        entry={dataset()}
        job={undefined}
        busy={false}
        t={t("zh-CN")}
        onOpen={noop}
        onAction={noop}
      />,
    );
    expect(row).toContain("Public EEG");
    expect(row).toContain("Example Provider");
    expect(row).toContain("1.2 GB");
    expect(row).toContain("未下载");
    expect(row).toContain("下载");
    expect((row.match(/data-dataset-action/g) ?? [])).toHaveLength(1);
    expect(row).not.toContain("dataset-compare-check");

    const downloaded = renderToStaticMarkup(
      <DatasetRow
        entry={dataset()}
        job={completedJob()}
        busy={false}
        t={t("zh-CN")}
        onOpen={noop}
        onAction={noop}
      />,
    );
    expect(downloaded).toContain("已在本机");
    expect(downloaded).toContain("已下载");
    expect((downloaded.match(/data-dataset-action/g) ?? [])).toHaveLength(1);
  });
});
