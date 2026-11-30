import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DatasetCatalogEntry } from "../utils/api";
import { translate } from "../i18n/translate";
import type { Locale } from "../i18n/types";
import { DatasetRow } from "../components/plugins/DatasetMarketplace";
import {
  InstallationSegmented,
  resourceHeaderCopy,
} from "../components/plugins/ResourcePageChrome";

const source = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
const t = (locale: Locale) => (key: string, vars?: Record<string, string | number>) =>
  translate(locale, key, vars);
const noop = () => undefined;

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

describe("resource page round 2 — the plugin grid is a stable two-column flow", () => {
  it("uses two minmax(360px, 1fr) columns with equal rows and no full-row last card", () => {
    const css = source("../styles/global.css");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(360px, 1fr))");
    expect(css).toContain("grid-auto-rows: 1fr");
    expect(css).not.toContain(".plugin-market__grid > .plugin-card:last-child");
    expect(css).not.toContain("nth-child(3n+1)");
    expect(css).not.toContain("nth-child(2n+1)");
  });
});

describe("resource page round 2 — one page title for every tab", () => {
  it("keeps 资源 and the page subtitle, moving the dataset sentence to a small note below the tabs", () => {
    const datasets = resourceHeaderCopy("datasets");
    expect(datasets.titleKey).toBe("marketplace.title");
    expect(datasets.subtitleKey).toBe("marketplace.subtitle");
    expect(datasets.noteKey).toBe("datasets.librarySubtitle");
    expect(translate("zh-CN", datasets.titleKey)).toBe("资源");
    expect(translate("zh-CN", datasets.subtitleKey)).toBe(
      "安装研究技能、知识资源和功能扩展，按需组合你的 BrainPilot。",
    );
    expect(translate("zh-CN", datasets.noteKey!)).toBe(
      "发现研究数据、比较适用范围，并管理本机下载。",
    );
    expect(resourceHeaderCopy("plugins").noteKey).toBeNull();

    const marketplace = source("../components/plugins/PluginMarketplace.tsx");
    expect(marketplace).toContain("t(header.titleKey)");
    expect(marketplace).toContain("t(header.subtitleKey)");
    expect(marketplace).toContain("plugin-market__tab-note");
    expect(marketplace).not.toContain("datasets.libraryTitle");
  });
});

describe("resource page round 2 — datasets filter only by download state", () => {
  it("renders 全部/已下载 for datasets, keeps 有更新 for plugins and drops the separate downloads button", () => {
    const datasets = renderToStaticMarkup(
      <InstallationSegmented
        onChange={noop}
        t={t("zh-CN")}
        value="all"
        variant="datasets"
      />,
    );
    expect(datasets).toContain("全部");
    expect(datasets).toContain("已下载");
    expect(datasets).not.toContain("已安装");
    expect(datasets).not.toContain("有更新");
    expect(datasets).toContain('aria-label="下载状态"');

    const plugins = renderToStaticMarkup(
      <InstallationSegmented value="all" t={t("zh-CN")} onChange={noop} />,
    );
    expect(plugins).toContain("已安装");
    expect(plugins).toContain("有更新");

    const datasetSource = source("../components/plugins/DatasetMarketplace.tsx");
    expect(datasetSource).toContain('variant="datasets"');
    expect(datasetSource).not.toContain("dataset-downloads__toggle");
    expect(datasetSource).not.toContain("HardDrive");
  });
});

describe("resource page round 2 — dataset download action is secondary and gated", () => {
  it("uses the ghost button and enables it only when the dataset is downloadable", () => {
    const available = renderToStaticMarkup(
      <DatasetRow
        entry={dataset()}
        job={undefined}
        busy={false}
        t={t("zh-CN")}
        onOpen={noop}
        onAction={noop}
      />,
    );
    const availableAction = available.match(/<button[^>]*data-dataset-action[^>]*>/)?.[0] ?? "";
    expect(availableAction).toContain("plugin-card__button--ghost");
    expect(availableAction).not.toMatch(/\sdisabled(?:="")?/);

    const blocked = renderToStaticMarkup(
      <DatasetRow
        entry={dataset({ downloadAvailable: false })}
        job={undefined}
        busy={false}
        t={t("zh-CN")}
        onOpen={noop}
        onAction={noop}
      />,
    );
    const blockedAction = blocked.match(/<button[^>]*data-dataset-action[^>]*>/)?.[0] ?? "";
    expect(blockedAction).toContain("plugin-card__button--ghost");
    expect(blockedAction).toMatch(/\sdisabled(?:="")?/);
    expect(blocked).toContain("未下载");
  });
});
