import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, RefreshCw, Search } from "lucide-react";
import type { TranslateVars } from "../../i18n/translate";
import {
  PLUGIN_CAPABILITY_FILTERS,
  capabilityLabelKey,
  type PluginCapabilityFilter,
} from "./pluginCatalog";
import { pluginCapabilityIcon } from "./pluginIcons";

export { PLUGIN_CAPABILITY_FILTERS, capabilityLabelKey } from "./pluginCatalog";

type Translator = (key: string, vars?: TranslateVars) => string;

export type ResourceInstallationFilter = "all" | "installed" | "updates";
export type ResourceInstallationFilterVariant = "plugins" | "datasets";
export const RESOURCE_INSTALLATION_FILTERS: readonly ResourceInstallationFilter[] = [
  "all",
  "installed",
  "updates",
];
export const RESOURCE_DATASET_INSTALLATION_FILTERS: readonly ResourceInstallationFilter[] = [
  "all",
  "installed",
];

/** Every tab shares one page title; only the dataset tab adds a short note. */
export function resourceHeaderCopy(category: string): {
  titleKey: string;
  subtitleKey: string;
  noteKey: string | null;
} {
  return {
    titleKey: "marketplace.title",
    subtitleKey: "marketplace.subtitle",
    noteKey: category === "datasets" ? "datasets.librarySubtitle" : null,
  };
}

/** A failure is always an em dash, never a misleading zero. */
export function summaryCountText(value: number | null, failed: boolean): string {
  if (failed) return "—";
  return value === null ? "…" : String(value);
}

/** Quiet inventory readout next to the page title. No boxes, no badges. */
export function ResourceSummaryBand({
  installed,
  enabled,
  failed,
  t,
}: {
  installed: number | null;
  enabled: number | null;
  failed: boolean;
  t: Translator;
}) {
  return (
    <p className="plugin-market__summary" aria-live="polite">
      <span>
        {summaryCountText(installed, failed)} {t("marketplace.summary.installed")}
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {summaryCountText(enabled, failed)} {t("marketplace.summary.enabled")}
      </span>
    </p>
  );
}

/** Page-level title row: restrained heading, quiet summary, search and refresh. */
export function ResourcePageHeader({
  titleId,
  title,
  summary,
  search,
  loading,
  refreshLabel,
  onRefresh,
}: {
  titleId: string;
  title: string;
  summary?: ReactNode;
  search?: ReactNode;
  loading: boolean;
  refreshLabel: string;
  onRefresh: () => void;
}) {
  return (
    <header className="plugin-market__header">
      <div className="plugin-market__header-title">
        <h1 id={titleId}>{title}</h1>
        {summary}
      </div>
      <div className="plugin-market__header-tools">
        {search}
        <button
          aria-label={refreshLabel}
          className="plugin-market__refresh"
          disabled={loading}
          onClick={onRefresh}
          title={refreshLabel}
          type="button"
        >
          <RefreshCw
            aria-hidden="true"
            className={loading ? "is-spinning" : undefined}
            size={16}
            strokeWidth={1.75}
          />
        </button>
      </div>
    </header>
  );
}

export interface ResourceSelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

/** A real single-choice dropdown (not a row of chips). */
export function ResourceSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ResourceSelectOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerPointerRef = useRef(false);
  const optionsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.find((option) => option.value === value) ?? options[0];
  const currentIndex = options.findIndex((option) => option.value === value);

  // Focus management when opening
  useEffect(() => {
    if (!open) return;
    const targetIndex = currentIndex >= 0 ? currentIndex : 0;
    optionsRef.current[targetIndex]?.focus();
  }, [open, currentIndex]);

  // Outside click and escape handling
  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Esc") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  // Close on focus leaving the component, or returning to the trigger via Shift+Tab.
  // Do not intercept Tab: the browser moves focus first, focusout fires afterwards.
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    if (!root) return;
    const handleFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      const movedOutside = !root.contains(next);
      const movedToTrigger = next === triggerRef.current && !triggerPointerRef.current;
      if (movedOutside || movedToTrigger) {
        setOpen(false);
      }
    };
    root.addEventListener("focusout", handleFocusOut);
    return () => {
      root.removeEventListener("focusout", handleFocusOut);
    };
  }, [open]);

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    let handled = false;
    if (event.key === "ArrowDown") {
      const nextIndex = Math.min(index + 1, options.length - 1);
      optionsRef.current[nextIndex]?.focus();
      handled = true;
    } else if (event.key === "ArrowUp") {
      const prevIndex = Math.max(index - 1, 0);
      optionsRef.current[prevIndex]?.focus();
      handled = true;
    } else if (event.key === "Home") {
      optionsRef.current[0]?.focus();
      handled = true;
    } else if (event.key === "End") {
      optionsRef.current[options.length - 1]?.focus();
      handled = true;
    }
    if (handled) {
      event.preventDefault();
    }
  };

  const handleSelect = (optionValue: string) => {
    onChange(optionValue);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className="resource-select" ref={rootRef}>
      <button
        ref={triggerRef}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={label}
        className="resource-select__trigger"
        onClick={() => {
          triggerPointerRef.current = false;
          setOpen((value) => !value);
        }}
        onPointerDown={() => {
          triggerPointerRef.current = true;
        }}
        onPointerCancel={() => {
          triggerPointerRef.current = false;
        }}
        onPointerUp={() => {
          triggerPointerRef.current = false;
        }}
        type="button"
      >
        <span>{current?.label ?? label}</span>
        <ChevronDown aria-hidden="true" size={14} strokeWidth={1.75} />
      </button>
      {open ? (
        <div className="resource-select__menu" role="listbox" aria-label={label}>
          {options.map((option, index) => (
            <button
              ref={(el) => {
                optionsRef.current[index] = el;
              }}
              aria-selected={option.value === value}
              className={option.value === value ? "is-active" : ""}
              key={option.value}
              onClick={() => handleSelect(option.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              role="option"
              tabIndex={-1}
              type="button"
            >
              {option.icon}
              <span>{option.label}</span>
              {option.value === value ? (
                <Check aria-hidden="true" size={13} strokeWidth={1.75} />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function InstallationSegmented({
  value,
  onChange,
  t,
  updatesDisabled = false,
  updatesTitle,
  variant = "plugins",
}: {
  value: ResourceInstallationFilter;
  onChange: (value: ResourceInstallationFilter) => void;
  t: Translator;
  updatesDisabled?: boolean;
  updatesTitle?: string;
  variant?: ResourceInstallationFilterVariant;
}) {
  const items =
    variant === "datasets"
      ? RESOURCE_DATASET_INSTALLATION_FILTERS
      : RESOURCE_INSTALLATION_FILTERS;
  const labelKey = (item: ResourceInstallationFilter) =>
    item === "all"
      ? "marketplace.filterAll"
      : item === "installed"
        ? variant === "datasets"
          ? "datasets.filterDownloaded"
          : "marketplace.filterInstalled"
        : "marketplace.filterUpdates";
  const label =
    variant === "datasets"
      ? t("datasets.downloadFilter")
      : t("marketplace.installationFilter");
  return (
    <div className="plugin-market__segmented" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          aria-pressed={value === item}
          className={value === item ? "is-active" : ""}
          disabled={item === "updates" && updatesDisabled}
          key={item}
          onClick={() => onChange(item)}
          title={item === "updates" && updatesDisabled ? updatesTitle : undefined}
          type="button"
        >
          {t(labelKey(item))}
        </button>
      ))}
    </div>
  );
}

export function ResourceSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  return (
    <label className="plugin-market__search">
      <Search aria-hidden="true" size={15} strokeWidth={1.75} />
      <input
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type="search"
        value={value}
      />
    </label>
  );
}

export function PluginFilterBar({
  capabilityFilter,
  installationFilter,
  query,
  t,
  onCapabilityFilterChange,
  onInstallationFilterChange,
  onQueryChange,
}: {
  capabilityFilter: PluginCapabilityFilter;
  installationFilter: ResourceInstallationFilter;
  query: string;
  t: Translator;
  onCapabilityFilterChange: (value: PluginCapabilityFilter) => void;
  onInstallationFilterChange: (value: ResourceInstallationFilter) => void;
  onQueryChange: (value: string) => void;
}) {
  const options: ResourceSelectOption[] = PLUGIN_CAPABILITY_FILTERS.map((item) => {
    const Icon = item === "all" ? null : pluginCapabilityIcon(item);
    return {
      value: item,
      label: t(capabilityLabelKey(item)),
      icon: Icon ? <Icon aria-hidden="true" size={14} strokeWidth={1.75} /> : undefined,
    };
  });
  return (
    <div className="plugin-market__filters">
      <ResourceSelect
        label={t("marketplace.capabilityFilter.label")}
        onChange={(value) => onCapabilityFilterChange(value as PluginCapabilityFilter)}
        options={options}
        value={capabilityFilter}
      />
      <div className="plugin-market__filter-right">
        <ResourceSearch
          ariaLabel={t("marketplace.search")}
          onChange={onQueryChange}
          placeholder={t("marketplace.search")}
          value={query}
        />
        <InstallationSegmented
          onChange={onInstallationFilterChange}
          t={t}
          value={installationFilter}
        />
      </div>
    </div>
  );
}
