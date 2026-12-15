import { Check, ChevronDown, Search, X } from "lucide-react";
import type { SessionResourceCatalog, SessionResourceSelection, SessionResourceTab } from "./sessionResources";
import {
  catalogItemsForTab,
  filterResourceItems,
  isSelected,
  selectedResourceCount,
  toolFailureReason,
} from "./sessionResources";

type Translator = (key: string, vars?: Record<string, string | number>) => string;

const TABS: SessionResourceTab[] = ["skills", "knowledgeBases", "datasets", "tools"];

const TAB_LABEL: Record<SessionResourceTab, string> = {
  skills: "chat.resources.tab.skills",
  knowledgeBases: "chat.resources.tab.knowledgeBases",
  datasets: "chat.resources.tab.datasets",
  tools: "chat.resources.tab.tools",
};

const EMPTY_LABEL: Record<SessionResourceTab, string> = {
  skills: "chat.resources.empty.skills",
  knowledgeBases: "chat.resources.empty.knowledgeBases",
  datasets: "chat.resources.empty.datasets",
  tools: "chat.resources.empty.tools",
};

export function SessionResourcesPanel({
  tab,
  query,
  catalog,
  selection,
  onTabChange,
  onQueryChange,
  onToggle,
  onClear,
  onClose,
  onOpenSettings,
  t,
}: {
  tab: SessionResourceTab;
  query: string;
  catalog: SessionResourceCatalog;
  selection: SessionResourceSelection;
  onTabChange: (tab: SessionResourceTab) => void;
  onQueryChange: (query: string) => void;
  onToggle: (tab: SessionResourceTab, id: string, checked: boolean) => void;
  onClear: () => void;
  onClose: () => void;
  /** Jump to Settings → Tools; the failed-row action needs a host callback. */
  onOpenSettings?: (trigger?: HTMLElement) => void;
  t: Translator;
}) {
  const items = filterResourceItems(catalogItemsForTab(catalog, tab), query);
  const count = selectedResourceCount(selection);
  // Names can coincide across installations or within a built-in category.
  // Count before filtering so the distinguishing label survives a search.
  const names = new Map<string, number>();
  for (const item of catalogItemsForTab(catalog, tab)) {
    names.set(item.name, (names.get(item.name) ?? 0) + 1);
  }

  return (
    <div
      aria-label={t("chat.resources.title")}
      className="session-resources-panel session-resources-panel--quiet"
      data-testid="session-resources-panel"
      role="dialog"
    >
      <header className="session-resources-panel__header">
        <strong>{t("chat.resources.title")}</strong>
        <button
          aria-label={t("chat.resources.close")}
          className="session-resources-panel__close"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden="true" size={15} />
        </button>
      </header>

      <p className="session-resources-hint">
        {t(tab === "datasets" ? "chat.resources.unsupported" : "chat.resources.hint")}
      </p>

      <div aria-label={t("chat.resources.title")} className="session-resources-tabs" role="tablist">
        {TABS.map((item) => (
          <button
            aria-selected={tab === item}
            className={tab === item ? "is-active" : ""}
            key={item}
            onClick={() => onTabChange(item)}
            tabIndex={tab === item ? 0 : -1}
            onKeyDown={(event) => {
              const pos = TABS.indexOf(item);
              const next = event.key === "ArrowRight" ? (pos + 1) % TABS.length
                : event.key === "ArrowLeft" ? (pos + TABS.length - 1) % TABS.length
                : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : -1;
              if (next < 0) return;
              event.preventDefault();
              onTabChange(TABS[next]);
              event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}
            role="tab"
            type="button"
          >
            {t(TAB_LABEL[item])}
          </button>
        ))}
      </div>

      <label className="session-resources-search">
        <Search aria-hidden="true" size={14} />
        <input
          aria-label={t("chat.resources.search")}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t("chat.resources.search")}
          type="search"
          value={query}
        />
      </label>

      {catalog.errors[tab] ? (
        <p className="session-resources-empty" role="alert">{t("chat.resources.loadFailed")}</p>
      ) : null}

      <div className="session-resources-list" role="list">
        {catalog.loading ? (
          <p className="session-resources-empty">{t("chat.resources.loading")}</p>
        ) : items.length === 0 ? (
          <p className="session-resources-empty">{t(EMPTY_LABEL[tab])}</p>
        ) : items.map((item) => {
          const checked = isSelected(selection, tab, item.id);
          const disabled = item.disabled === true || tab === "datasets";
          const failureReason = item.runtimeState === "failed"
            ? toolFailureReason(item.runtimeError, t)
            : null;
          return (
            <label
              className={`session-resource-row ${disabled ? "is-disabled" : ""} ${item.runtimeState === "failed" ? "is-failed" : ""}`}
              key={item.id}
              role="listitem"
            >
              <input
                checked={checked}
                data-testid={`resource-checkbox-${tab}-${item.id}`}
                disabled={disabled}
                onChange={(event) => onToggle(tab, item.id, event.target.checked)}
                type="checkbox"
              />
              <span className="session-resource-row__text">
                <span className="session-resource-row__name">{item.name}</span>
                {failureReason !== null ? (
                  <small
                    className="session-resource-row__failure"
                    title={t("chat.resources.tool.failedWithReason", { reason: failureReason })}
                  >
                    <span aria-hidden="true" className="session-resource-row__status-dot is-failed" />
                    {t("chat.resources.tool.failed")}
                    <span className="session-resource-row__failure-reason">{failureReason}</span>
                  </small>
                ) : item.runtimeState === "connecting" ? (
                  <small className="session-resource-row__connecting">{t("chat.resources.tool.connecting")}</small>
                ) : (
                  <small title={item.description}>{item.description}</small>
                )}
              </span>
              {(names.get(item.name) ?? 0) > 1 ? (
                <span title={item.id} className={`session-resource-row__source ${item.source === "installed" ? "is-installed" : ""}`}>
                  {t(item.source === "installed" ? "chat.resources.source.installed" : "chat.resources.source.builtin")}
                  {" · "}{item.id.split("/").slice(0, -1).join("/") || item.id}
                </span>
              ) : null}
              {item.runtimeState === "failed" ? (
                onOpenSettings ? (
                  <button
                    className="session-resource-row__settings"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onOpenSettings(event.currentTarget);
                    }}
                    type="button"
                  >
                    {t("chat.resources.tool.openSettings")}
                  </button>
                ) : null
              ) : disabled ? (
                <span className="session-resource-row__unsupported">
                  {tab === "datasets" ? t("chat.resources.unsupported") : item.disabledReason ?? t("chat.resources.unsupported")}
                </span>
              ) : checked ? (
                <Check aria-hidden="true" className="session-resource-row__check" size={13} />
              ) : null}
            </label>
          );
        })}
      </div>

      <footer className="session-resources-panel__footer">
        <span>{t("chat.resources.selectedCount", { count })}</span>
        <button disabled={count === 0} onClick={onClear} type="button">
          {t("chat.resources.clear")}
        </button>
      </footer>
    </div>
  );
}

/** Compact tab strip for narrow panels; exported for layout tests. */
export function resourceTabLabel(tab: SessionResourceTab): string {
  return TAB_LABEL[tab];
}

/** A static chevron used by the trigger; kept here so both stay in sync. */
export function ResourceChevron() {
  return <ChevronDown aria-hidden="true" size={13} />;
}
