import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen, Database, Loader2, Package, Puzzle, RefreshCw, Sparkles } from "lucide-react";
import type { MarketplaceEntry as MarketplaceSdkEntry, PluginMarketCapability, PluginSourceFormat } from "@brainpilot/plugin-sdk";
import { useT } from "../../i18n/useT";
import { usePreferences } from "../../contexts/PreferencesContext";
import { api, type McpRuntimeStatus } from "../../utils/api";
import { trapFocusKeyDown } from "../settings/settingsModalStack";
import { useMarketplaceDialog } from "./useMarketplaceDialog";
import { DatasetMarketplace } from "./DatasetMarketplace";
import { updateMarketplaceLocation, useWorkspaceLocation } from "../shell/workspaceNavigation";
import { SettingsSectionState } from "../settings/SettingsSectionState";
import { PluginCardView } from "./PluginCardView";
import { PluginDetailView } from "./PluginDetailView";
import { PluginTrustDialog } from "./PluginTrustDialog";
import { PluginUninstallDialog } from "./PluginUninstallDialog";
import {
  enabledPluginCount,
  findPluginTrustReturnFocus,
  findPluginUninstallReturnFocus,
  firstNonEmptyCategory,
  isResourceTabDisabled,
  matchesPluginCapability,
  nextEnabledCategory,
  pluginDisplayName,
  pluginRuntimeFailed,
  pluginSearchText,
  shouldConfirmEnable,
  sortPluginEntries,
  trustDialogKeyAction,
  type PluginCapabilityFilter,
  type PluginRuntimeSummary,
} from "./pluginCatalog";
import {
  PluginFilterBar,
  ResourcePageHeader,
  ResourceSearch,
  ResourceSummaryBand,
  resourceHeaderCopy,
  ResourceSelect,
  InstallationSegmented,
  PLUGIN_CAPABILITY_FILTERS,
  capabilityLabelKey,
  type ResourceInstallationFilter,
} from "./ResourcePageChrome";
import { pluginCapabilityIcon } from "./pluginIcons";
import "./resourceClean.css";

export type MarketplaceCategory = "skills" | "knowledge" | "plugins" | "datasets";
type MarketplaceEntry = Awaited<ReturnType<typeof api.plugins.marketplace>>[number];
type InstalledEntry = Awaited<ReturnType<typeof api.plugins.installed>>[number];
type PluginUpdate = Awaited<ReturnType<typeof api.plugins.updates>>[number];
type RestartPrompt = { pluginId: string; pluginName: string; enabled: boolean };
export type PluginMcpRuntimeSummary = PluginRuntimeSummary;

const CATEGORIES: MarketplaceCategory[] = ["skills", "knowledge", "datasets", "plugins"];
export type MarketplaceSourceFilter = "all" | PluginSourceFormat | "verified";

export function sourceFormatForMarketplaceEntry(entry: Pick<MarketplaceSdkEntry, "sourceFormat">): PluginSourceFormat {
  return entry.sourceFormat ?? "brainpilot";
}

export function capabilitiesForMarketplaceEntry(entry: Pick<MarketplaceSdkEntry, "capabilities" | "manifest">): PluginMarketCapability[] {
  if (entry.capabilities?.length) return [...new Set(entry.capabilities)];
  return entry.manifest.contributes?.skills?.length ? ["skills"] : [];
}

export function marketplacePluginOffersRuntimeRefresh(entry: Pick<MarketplaceSdkEntry, "capabilities" | "manifest">): boolean {
  return capabilitiesForMarketplaceEntry(entry).includes("mcp");
}

export function restartPromptForMcpMutation(
  entry: Pick<MarketplaceSdkEntry, "capabilities" | "manifest">,
  wasEnabled: boolean,
  effect: "reload" | "remove",
  pluginName = entry.manifest.displayName,
): RestartPrompt | null {
  if (!wasEnabled || !marketplacePluginOffersRuntimeRefresh(entry)) return null;
  return {
    pluginId: entry.manifest.id,
    pluginName,
    enabled: effect === "reload",
  };
}

export function findMcpRestartReturnFocus(
  target: HTMLElement | null,
  pluginId: string,
  candidates: HTMLElement[],
): HTMLElement | null {
  if (target?.isConnected && target.tabIndex >= 0) return target;
  return candidates.find((candidate) => candidate.dataset.pluginToggleId === pluginId) ?? null;
}

export function shouldDismissMcpRestartPrompt(key: string, restarting: boolean): boolean {
  return !restarting && (key === "Escape" || key === "Esc");
}

export function mcpRuntimeSummaryForPlugin(status: McpRuntimeStatus | null, pluginId: string): PluginMcpRuntimeSummary | null {
  const servers = status?.servers.filter((server) => server.pluginId === pluginId) ?? [];
  if (servers.length === 0) return null;
  const failed = servers.filter((server) => server.state === "failed");
  return {
    state: failed.length === 0 ? "ready" : failed.length === servers.length ? "failed" : "degraded",
    errors: failed.map((server) => `${server.name}: ${server.error ?? "failed to start"}`),
  };
}

export function executesLocalCodeForMarketplaceEntry(entry: Pick<MarketplaceSdkEntry, "executesLocalCode" | "capabilities">): boolean {
  return entry.executesLocalCode ?? Boolean(entry.capabilities?.some((capability) => capability === "mcp" || capability === "hooks"));
}

export function matchesMarketplaceSource(entry: MarketplaceSdkEntry, filter: MarketplaceSourceFilter): boolean {
  if (filter === "all") return true;
  if (filter === "verified") return entry.verified === true;
  return sourceFormatForMarketplaceEntry(entry) === filter;
}

export function categoryForPluginKind(kind: string): MarketplaceCategory {
  if (kind === "skill-pack") return "skills";
  if (kind === "knowledge-base" || kind === "literature-provider") return "knowledge";
  return "plugins";
}

export function categoryForMarketplaceEntry(entry: MarketplaceEntry): MarketplaceCategory {
  // Superpowers is a built-in plugin whose contribution kind is "skills"; the
  // plugin page still lists it with the other three built-ins, as specified.
  if (entry.manifest.id === "external.superpowers") return "plugins";
  const contributions = entry.manifest.contributes;
  if (contributions?.skills?.length || entry.manifest.categories?.includes("skills")) return "skills";
  if (contributions?.knowledgeBases?.length || contributions?.literatureProviders?.length || entry.manifest.categories?.includes("knowledge")) return "knowledge";
  return categoryForPluginKind(entry.manifest.kind ?? "plugin");
}

export function matchesMarketplaceQuery(entry: MarketplaceEntry, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return true;
  return [
    ...pluginSearchText(entry),
    entry.publisher,
    entry.manifest.kind,
    entry.sourceFormat,
    entry.repositoryUrl,
    ...(entry.manifest.categories ?? []),
  ]
    .some((value) => value?.toLocaleLowerCase().includes(normalized));
}

interface MarketplaceProps {
  onOpenKnowledgeBase?: (trigger: HTMLElement) => void;
  onOpenDataset?: (path: string) => void;
  onUseDataset?: (path: string) => void;
}

type Failure = { detail: string; messageKey: string };
type TrustPrompt = { entry: MarketplaceEntry; trigger: HTMLElement | null };
type UninstallPrompt = { entry: MarketplaceEntry; trigger: HTMLElement | null };

export function PluginMarketplace({ onOpenKnowledgeBase, onOpenDataset, onUseDataset }: MarketplaceProps = {}) {
  const t = useT();
  const { language } = usePreferences();
  const { searchParams } = useWorkspaceLocation();
  const [marketplace, setMarketplace] = useState<MarketplaceEntry[]>([]);
  const [installed, setInstalled] = useState<InstalledEntry[]>([]);
  const [updates, setUpdates] = useState<PluginUpdate[]>([]);
  const categoryParam = searchParams.get("category") as MarketplaceCategory;
  const category = CATEGORIES.includes(categoryParam) ? categoryParam : "plugins";
  const header = resourceHeaderCopy(category);
  const [installationFilter, setInstallationFilter] = useState<ResourceInstallationFilter>("all");
  const [capabilityFilter, setCapabilityFilter] = useState<PluginCapabilityFilter>("all");
  const [queries, setQueries] = useState<Partial<Record<MarketplaceCategory, string>>>({});
  const query = searchParams.get("q") ?? "";
  const setQuery = (value: string) => {
    setQueries((current) => ({ ...current, [category]: value }));
    updateMarketplaceLocation({ q: value || null });
  };
  const setCategory = (next: MarketplaceCategory) => {
    setQueries((current) => ({ ...current, [category]: query }));
    updateMarketplaceLocation({ category: next, q: queries[next] ?? null, dataset: null, scope: null, plugin: null }, false);
  };
  const [loading, setLoading] = useState(true);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [enabledNotice, setEnabledNotice] = useState(false);
  const selectedPluginId = searchParams.get("plugin");
  const setSelectedPluginId = (id: string | null) => updateMarketplaceLocation({ plugin: id }, false);
  const closePluginDetails = useCallback(() => updateMarketplaceLocation({ plugin: null }), []);
  const [datasetRefresh, setDatasetRefresh] = useState(0);
  const [datasetCount, setDatasetCount] = useState<number | null>(null);
  const [datasetCountFailed, setDatasetCountFailed] = useState(false);
  const [restartPrompt, setRestartPrompt] = useState<RestartPrompt | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<McpRuntimeStatus | null>(null);
  const [trustPrompt, setTrustPrompt] = useState<TrustPrompt | null>(null);
  const [uninstallPrompt, setUninstallPrompt] = useState<UninstallPrompt | null>(null);
  const restartDialogRef = useRef<HTMLElement>(null);
  const restartDismissRef = useRef<HTMLButtonElement>(null);
  const restartReturnFocusRef = useRef<HTMLElement | null>(null);
  const trustDialogRef = useRef<HTMLElement>(null);
  const trustCancelRef = useRef<HTMLButtonElement>(null);
  const trustReturnFocusRef = useRef<HTMLElement | null>(null);
  const uninstallDialogRef = useRef<HTMLElement>(null);
  const uninstallCancelRef = useRef<HTMLButtonElement>(null);
  const uninstallReturnFocusRef = useRef<HTMLElement | null>(null);
  const marketplaceSurfaceRef = useRef<HTMLDivElement>(null);
  const restartingRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailure(null);
    setEnabledNotice(false);
    try {
      const [nextMarketplace, nextInstalled, nextUpdates, nextMcpStatus] = await Promise.all([
        api.plugins.marketplace(),
        api.plugins.installed(),
        api.plugins.updates(),
        api.mcpRuntime.status().catch(() => null),
      ]);
      setMarketplace(nextMarketplace);
      setInstalled(nextInstalled);
      setUpdates(nextUpdates);
      setMcpStatus(nextMcpStatus);
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: "marketplace.loadFailed",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener("brainpilot:plugins-changed", refresh);
    return () => window.removeEventListener("brainpilot:plugins-changed", refresh);
  }, [load]);

  useEffect(() => {
    let disposed = false;
    void api.datasets.catalog().then((entries) => {
      if (disposed) return;
      setDatasetCount(entries.length);
      setDatasetCountFailed(false);
    }).catch(() => {
      if (!disposed) setDatasetCountFailed(true);
    });
    return () => { disposed = true; };
  }, []);

  useEffect(() => () => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
  }, []);

  useEffect(() => {
    restartingRef.current = restarting;
  }, [restarting]);

  const closeRestartPrompt = useCallback(() => {
    if (!restartingRef.current) setRestartPrompt(null);
  }, []);

  useEffect(() => {
    if (!restartPrompt) return;
    restartReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusTimer = window.setTimeout(() => restartDismissRef.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = restartDialogRef.current;
      if (dialog && trapFocusKeyDown(dialog, event)) return;
      if (shouldDismissMcpRestartPrompt(event.key, restartingRef.current)) {
        event.preventDefault();
        closeRestartPrompt();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      const target = restartReturnFocusRef.current;
      const pluginId = restartPrompt.pluginId;
      window.setTimeout(() => {
        findMcpRestartReturnFocus(
          target,
          pluginId,
          Array.from(document.querySelectorAll<HTMLElement>("[data-plugin-toggle-id]")),
        )?.focus();
      }, 0);
    };
  }, [closeRestartPrompt, restartPrompt]);

  const closeTrustPrompt = useCallback(() => setTrustPrompt(null), []);

  useEffect(() => {
    if (!trustPrompt) return;
    trustReturnFocusRef.current = trustPrompt.trigger
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const focusTimer = window.setTimeout(() => trustCancelRef.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = trustDialogRef.current;
      if (dialog && trapFocusKeyDown(dialog, event)) return;
      if (trustDialogKeyAction(event.key) === "close") {
        // The detail dialog below also listens for Escape on window; stop here
        // so closing the confirmation does not also close the plugin detail.
        event.preventDefault();
        event.stopImmediatePropagation();
        closeTrustPrompt();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      const target = trustReturnFocusRef.current;
      const pluginId = trustPrompt.entry.manifest.id;
      window.setTimeout(() => {
        findPluginTrustReturnFocus(
          target,
          pluginId,
          Array.from(document.querySelectorAll<HTMLElement>("[data-plugin-trust-trigger-id]")),
        )?.focus();
      }, 0);
    };
  }, [closeTrustPrompt, trustPrompt]);

  const closeUninstallPrompt = useCallback(() => setUninstallPrompt(null), []);

  useEffect(() => {
    if (!uninstallPrompt) return;
    uninstallReturnFocusRef.current = uninstallPrompt.trigger
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const focusTimer = window.setTimeout(() => uninstallCancelRef.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = uninstallDialogRef.current;
      if (dialog && trapFocusKeyDown(dialog, event)) return;
      if (trustDialogKeyAction(event.key) === "close") {
        // Keep Escape from also closing the detail dialog underneath.
        event.preventDefault();
        event.stopImmediatePropagation();
        closeUninstallPrompt();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      const target = uninstallReturnFocusRef.current;
      const pluginId = uninstallPrompt.entry.manifest.id;
      window.setTimeout(() => {
        findPluginUninstallReturnFocus(
          target,
          pluginId,
          Array.from(document.querySelectorAll<HTMLElement>("[data-plugin-uninstall-trigger-id], [data-plugin-toggle-id]")),
        )?.focus();
      }, 0);
    };
  }, [closeUninstallPrompt, uninstallPrompt]);

  const overlayOpen = Boolean(restartPrompt || trustPrompt || uninstallPrompt);
  const detailDialogRef = useMarketplaceDialog(selectedPluginId, closePluginDetails, overlayOpen);

  useEffect(() => {
    const surface = marketplaceSurfaceRef.current;
    if (!surface) return;
    if (overlayOpen) surface.setAttribute("inert", "");
    else surface.removeAttribute("inert");
  }, [overlayOpen]);

  const installedById = useMemo(() => new Map(installed.map((entry) => [entry.manifest.id, entry])), [installed]);
  const updatesById = useMemo(() => new Map(updates.map((entry) => [entry.pluginId, entry])), [updates]);
  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map((item) => {
    if (item === "datasets") return [item, datasetCountFailed ? null : datasetCount];
    if (loading || failure) return [item, null];
    return [item, marketplace.filter((entry) => categoryForMarketplaceEntry(entry) === item).length];
  })) as Record<MarketplaceCategory, number | null>, [datasetCount, datasetCountFailed, failure, loading, marketplace]);
  const countsReady = !loading && !failure && datasetCount !== null;
  useEffect(() => {
    if (!countsReady) return;
    if ((counts[category] ?? 0) > 0) return;
    const fallback = firstNonEmptyCategory(counts) as MarketplaceCategory | null;
    if (!fallback || fallback === category) return;
    updateMarketplaceLocation({ category: fallback, q: queries[fallback] ?? null, dataset: null, scope: null, plugin: null }, false);
  }, [category, counts, countsReady, queries]);
  const visible = useMemo(() => {
    const entries = marketplace.filter((entry) => {
      if (categoryForMarketplaceEntry(entry) !== category) return false;
      if (category === "plugins" && !matchesPluginCapability(entry, capabilityFilter)) return false;
      if (!matchesMarketplaceQuery(entry, query)) return false;
      if (installationFilter === "installed") return installedById.has(entry.manifest.id);
      if (installationFilter === "updates") return updatesById.has(entry.manifest.id);
      return true;
    });
    return sortPluginEntries(entries);
  }, [category, capabilityFilter, installationFilter, installedById, marketplace, query, updatesById]);
  const enabledCount = enabledPluginCount(installed, (pluginId) => pluginRuntimeFailed(mcpStatus, pluginId));
  const selectedEntry = marketplace.find((entry) => entry.manifest.id === selectedPluginId) ?? null;
  const selectedInstalled = selectedEntry ? installedById.get(selectedEntry.manifest.id) : undefined;
  const selectedUpdate = selectedEntry ? updatesById.get(selectedEntry.manifest.id) : undefined;

  const showEnabledNotice = () => {
    setEnabledNotice(true);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setEnabledNotice(false);
      noticeTimerRef.current = null;
    }, 6000);
  };

  const promptForEnabledMcpMutation = (id: string, effect: "reload" | "remove") => {
    const entry = marketplace.find((candidate) => candidate.manifest.id === id);
    if (!entry) return;
    const prompt = restartPromptForMcpMutation(
      entry,
      installedById.get(id)?.enabled === true,
      effect,
      pluginDisplayName(entry, language),
    );
    if (!prompt) return;
    setSelectedPluginId(null);
    setRestartError(null);
    setRestartPrompt(prompt);
  };

  const install = async (id: string) => {
    setBusyPluginId(id);
    setFailure(null);
    try {
      await api.plugins.install(id);
      await load();
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: "marketplace.actionFailed",
      });
    } finally {
      setBusyPluginId(null);
    }
  };

  const toggle = async (id: string, enabled: boolean) => {
    setBusyPluginId(id);
    setFailure(null);
    try {
      await api.plugins.setEnabled(id, enabled);
      await load();
      if (enabled) showEnabledNotice();
      const entry = marketplace.find((candidate) => candidate.manifest.id === id);
      if (entry && marketplacePluginOffersRuntimeRefresh(entry)) {
        setSelectedPluginId(null);
        setRestartError(null);
        setRestartPrompt({
          pluginId: id,
          pluginName: pluginDisplayName(entry, language),
          enabled,
        });
      }
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: enabled ? "marketplace.enableFailed" : "marketplace.actionFailed",
      });
    } finally {
      setBusyPluginId(null);
    }
  };

  const requestToggle = (trigger: HTMLElement, id: string, enabled: boolean) => {
    if (enabled) {
      const entry = marketplace.find((candidate) => candidate.manifest.id === id);
      if (entry && shouldConfirmEnable(entry)) {
        setTrustPrompt({ entry, trigger });
        return;
      }
    }
    void toggle(id, enabled);
  };

  const confirmTrust = () => {
    const prompt = trustPrompt;
    if (!prompt) return;
    setTrustPrompt(null);
    void toggle(prompt.entry.manifest.id, true);
  };

  const restartRuntime = async () => {
    setRestarting(true);
    setRestartError(null);
    try {
      await api.runtime.restart();
      await load();
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("brainpilot:runtime-restarted"));
      setRestartPrompt(null);
    } catch (reason) {
      setRestartError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setRestarting(false);
    }
  };

  const update = async (id: string) => {
    setBusyPluginId(id);
    setFailure(null);
    try {
      await api.plugins.update(id);
      await load();
      promptForEnabledMcpMutation(id, "reload");
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: "marketplace.actionFailed",
      });
    } finally {
      setBusyPluginId(null);
    }
  };

  const rollback = async (id: string) => {
    setBusyPluginId(id);
    setFailure(null);
    try {
      await api.plugins.rollback(id);
      await load();
      promptForEnabledMcpMutation(id, "reload");
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: "marketplace.actionFailed",
      });
    } finally {
      setBusyPluginId(null);
    }
  };

  const requestUninstall = (trigger: HTMLElement, id: string) => {
    const entry = marketplace.find((candidate) => candidate.manifest.id === id);
    if (!entry) return;
    setUninstallPrompt({ entry, trigger });
  };

  const confirmUninstall = () => {
    const prompt = uninstallPrompt;
    if (!prompt) return;
    setUninstallPrompt(null);
    void uninstall(prompt.entry.manifest.id);
  };

  const uninstall = async (id: string) => {
    setBusyPluginId(id);
    setFailure(null);
    try {
      await api.plugins.remove(id);
      setSelectedPluginId(null);
      await load();
      promptForEnabledMcpMutation(id, "remove");
    } catch (reason) {
      setFailure({
        detail: reason instanceof Error ? reason.message : String(reason),
        messageKey: "marketplace.actionFailed",
      });
    } finally {
      setBusyPluginId(null);
    }
  };

  const resetFilters = () => {
    setQuery("");
    setCapabilityFilter("all");
    setInstallationFilter("all");
  };

  const categoryEntries = marketplace.filter((entry) => categoryForMarketplaceEntry(entry) === category);
  const catalogEmpty = categoryEntries.length === 0
    && !query
    && capabilityFilter === "all"
    && installationFilter === "all";
  const emptyMessage = catalogEmpty
    ? t(category === "skills" ? "marketplace.skillsEmpty" : category === "knowledge" ? "marketplace.knowledgeEmpty" : "marketplace.emptyCatalog")
    : category === "knowledge" && !query
      ? t("marketplace.knowledgeEmpty")
      : t("marketplace.emptyFiltered");

  return (
    <main className="plugin-market" aria-labelledby="plugin-market-title">
      <div
        ref={marketplaceSurfaceRef}
        className="plugin-market__surface"
        aria-hidden={overlayOpen ? true : undefined}
      >
      <section className="plugin-market__catalog">
        <ResourcePageHeader
          loading={loading}
          onRefresh={() => category === "datasets" ? setDatasetRefresh((value) => value + 1) : void load()}
          refreshLabel={t(category === "datasets" ? "datasets.refresh" : "marketplace.refresh")}
          search={(
            <ResourceSearch
              ariaLabel={t(category === "datasets" ? "datasets.search" : "marketplace.search")}
              onChange={setQuery}
              placeholder={t(category === "datasets" ? "datasets.search" : "marketplace.search")}
              value={query}
            />
          )}
          summary={category !== "datasets" && (failure || installed.length > 0) ? (
            <ResourceSummaryBand
              enabled={loading ? null : enabledCount}
              failed={Boolean(failure)}
              installed={loading ? null : installed.length}
              t={t}
            />
          ) : null}
          title={t(header.titleKey)}
          titleId="plugin-market-title"
        />

        <div className="plugin-market__toolbar">
          <div className="plugin-market__categories" role="tablist" aria-label={t("marketplace.title")}>
            {CATEGORIES.map((item) => {
              const tabDisabled = isResourceTabDisabled(counts[item], countsReady);
              return (
                <button
                  aria-selected={category === item}
                  className={category === item ? "is-active" : ""}
                  data-category={item}
                  data-empty-hint={tabDisabled ? t("marketplace.emptyTab") : undefined}
                  disabled={tabDisabled}
                  key={item}
                  onClick={() => setCategory(item)}
                  tabIndex={category === item ? 0 : -1}
                  title={tabDisabled ? t("marketplace.emptyTab") : undefined}
                  onKeyDown={(event) => {
                    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                    if (!offset && event.key !== "Home" && event.key !== "End") return;
                    event.preventDefault();
                    const enabled = (candidate: MarketplaceCategory) => !isResourceTabDisabled(counts[candidate], countsReady);
                    const target = event.key === "Home"
                      ? CATEGORIES.find(enabled) ?? item
                      : event.key === "End"
                        ? [...CATEGORIES].reverse().find(enabled) ?? item
                        : nextEnabledCategory(item, offset as 1 | -1, counts) as MarketplaceCategory;
                    setCategory(target);
                    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-category="${target}"]`)?.focus();
                  }}
                  role="tab"
                  type="button"
                >
                  {(() => {
                    const TabIcon = {
                      skills: Sparkles,
                      knowledge: BookOpen,
                      datasets: Database,
                      plugins: Puzzle,
                    }[item];
                    return <TabIcon size={16} strokeWidth={1.75} aria-hidden="true" />;
                  })()}
                  <span>{t(`marketplace.category.${item}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {category !== "datasets" && category === "plugins" ? (
          <div className="plugin-market__filters--clean">
            <ResourceSelect
              label={t("marketplace.capabilityFilter.label")}
              onChange={(value) => setCapabilityFilter(value as PluginCapabilityFilter)}
              options={PLUGIN_CAPABILITY_FILTERS.map((item) => {
                const Icon = item === "all" ? null : pluginCapabilityIcon(item);
                return {
                  value: item,
                  label: t(capabilityLabelKey(item)),
                  icon: Icon ? <Icon aria-hidden="true" size={14} strokeWidth={1.75} /> : undefined,
                };
              })}
              value={capabilityFilter}
            />
            <div className="plugin-market__filter-right">
              <InstallationSegmented
                onChange={setInstallationFilter}
                t={t}
                value={installationFilter}
              />
            </div>
          </div>
        ) : null}

        {category === "datasets" ? <DatasetMarketplace onCount={(count) => { setDatasetCount(count); setDatasetCountFailed(false); }} query={query} onQueryChange={setQuery} refreshSignal={datasetRefresh} onOpenDataset={onOpenDataset} onUseDataset={onUseDataset} /> : <>
        {category === "knowledge" && onOpenKnowledgeBase ? <div className="plugin-market__notice"><span>{t("marketplace.myKnowledgeHint")}</span><button className="plugin-card__button" type="button" onClick={(event) => onOpenKnowledgeBase(event.currentTarget)}>{t("marketplace.myKnowledge")}</button></div> : null}

        {enabledNotice ? <p aria-live="polite" className="plugin-market__notice plugin-market__enable-notice" role="status">{t("marketplace.enabledNotice")}</p> : null}
        {failure ? (
          <SettingsSectionState
            status="error"
            message={t(failure.messageKey)}
            detail={failure.detail}
            retryLabel={t("marketplace.retry")}
            onRetry={() => void load()}
          />
        ) : null}
        {loading && marketplace.length === 0 ? (
          <SettingsSectionState
            status="loading"
            message={t("marketplace.loading")}
            retryLabel={t("marketplace.retry")}
            onRetry={() => void load()}
          />
        ) : null}
        {!loading && !failure && visible.length === 0 ? (
          <SettingsSectionState
            status="empty"
            icon={<Package size={22} strokeWidth={1.75} aria-hidden="true" />}
            message={emptyMessage}
            retryLabel={catalogEmpty ? t("marketplace.refresh") : t("datasets.resetFilters")}
            onRetry={() => { if (catalogEmpty) void load(); else resetFilters(); }}
          />
        ) : null}

        <div className="plugin-market__grid">
          {visible.map((entry) => (
            <PluginCardView
              busy={busyPluginId === entry.manifest.id}
              entry={entry}
              installed={installedById.get(entry.manifest.id)}
              key={entry.manifest.id}
              locale={language}
              onInstall={(id) => void install(id)}
              onOpenDetails={(id) => setSelectedPluginId(id)}
              onToggle={requestToggle}
              onUpdate={(id) => void update(id)}
              runtime={installedById.get(entry.manifest.id)?.enabled ? mcpRuntimeSummaryForPlugin(mcpStatus, entry.manifest.id) : null}
              t={t}
              update={updatesById.get(entry.manifest.id)}
            />
          ))}
        </div>
        </>}
      </section>

      {selectedEntry ? (
        <PluginDetailView
          busy={busyPluginId === selectedEntry.manifest.id}
          dialogRef={detailDialogRef}
          entry={selectedEntry}
          installed={selectedInstalled}
          locale={language}
          onClose={() => setSelectedPluginId(null)}
          onInstall={(id) => void install(id)}
          onRollback={(id) => void rollback(id)}
          onToggle={requestToggle}
          onUninstall={requestUninstall}
          onUpdate={(id) => void update(id)}
          runtime={selectedInstalled?.enabled ? mcpRuntimeSummaryForPlugin(mcpStatus, selectedEntry.manifest.id) : null}
          t={t}
          update={selectedUpdate ?? null}
        />
      ) : null}
      </div>

      {trustPrompt ? (
        <PluginTrustDialog
          cancelRef={trustCancelRef}
          entry={trustPrompt.entry}
          locale={language}
          onCancel={closeTrustPrompt}
          onConfirm={confirmTrust}
          t={t}
        />
      ) : null}

      {uninstallPrompt ? (
        <PluginUninstallDialog
          cancelRef={uninstallCancelRef}
          dialogRef={uninstallDialogRef}
          entry={uninstallPrompt.entry}
          locale={language}
          onCancel={closeUninstallPrompt}
          onConfirm={confirmUninstall}
          t={t}
        />
      ) : null}

      {restartPrompt ? (
        <div className="plugin-detail-layer plugin-restart-layer">
          <section ref={restartDialogRef} aria-labelledby="plugin-restart-title" aria-modal="true" className="plugin-restart-dialog" role="dialog">
            <div className="plugin-restart-dialog__header">
              <span className="plugin-restart-dialog__icon"><RefreshCw className={restarting ? "is-spinning" : ""} size={18} strokeWidth={1.75} aria-hidden="true" /></span>
              <div>
                <h2 id="plugin-restart-title">{t("marketplace.restart.title")}</h2>
                <p>{t(restartPrompt.enabled ? "marketplace.restart.enabledBody" : "marketplace.restart.disabledBody", { plugin: restartPrompt.pluginName })}</p>
              </div>
            </div>
            {restartError ? <div className="plugin-restart-dialog__error">{restartError}</div> : null}
            <div className="plugin-restart-dialog__actions">
              <button ref={restartDismissRef} className="plugin-card__button plugin-card__button--ghost" disabled={restarting} onClick={closeRestartPrompt} type="button"><ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.restart.later")}</button>
              <button className="plugin-card__button" disabled={restarting} onClick={() => void restartRuntime()} type="button">
                {restarting ? <Loader2 className="is-spinning" size={15} strokeWidth={1.75} aria-hidden="true" /> : <RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />}{t(restarting ? "marketplace.restart.restarting" : "marketplace.restart.now")}
              </button>
            </div>
          </section>
        </div>
      ) : null}

    </main>
  );
}
