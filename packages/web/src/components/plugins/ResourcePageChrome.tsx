import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import type { TranslateVars } from "../../i18n/translate";
import {
  PLUGIN_CAPABILITY_FILTERS,
  capabilityLabelKey,
  type PluginCapabilityFilter,
} from "./pluginCatalog";
import { pluginCapabilityIcon } from "./pluginIcons";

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
    <p className="plugin-market__info" aria-live="polite">
      <span>
        {t("marketplace.summary.installed")}{" "}
        <strong>{summaryCountText(installed, failed)}</strong>
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {t("marketplace.summary.enabled")}{" "}
        <strong>{summaryCountText(enabled, failed)}</strong>
      </span>
    </p>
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
  const current = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Esc") setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="resource-select" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={label}
        className="resource-select__trigger"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span>{current?.label ?? label}</span>
        <ChevronDown aria-hidden="true" size={14} />
      </button>
      {open ? (
        <div className="resource-select__menu" role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              aria-selected={option.value === value}
              className={option.value === value ? "is-active" : ""}
              key={option.value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              role="option"
              type="button"
            >
              {option.icon}
              <span>{option.label}</span>
              {option.value === value ? <Check aria-hidden="true" size={13} /> : null}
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
      <Search size={16} />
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
      icon: Icon ? <Icon aria-hidden="true" size={13} /> : undefined,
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
