import { LoadingShape } from "../LoadingShape";
import type { ReactElement } from "react";
import { Check, ChevronDown, Search, X, Wrench, Database, BookOpen, Package, Settings } from "lucide-react";
import type { SessionResourceCatalog, SessionResourceSelection, SessionResourceTab, SessionResourceItem } from "./sessionResources";
import {
  catalogItemsForTab,
  filterResourceItems,
  isSelected,
  selectedResourceCount,
  toolFailureReason,
} from "./sessionResources";
import {
  filterSkillChoices,
  groupSkillChoices,
  isSkillChoiceSelected,
  type SkillChoice,
} from "./skillChoices";
import "./resourceSources.css";
import "../plugins/resourceClean.css";

type Translator = (key: string, vars?: Record<string, string | number>) => string;

const TABS: SessionResourceTab[] = ["skills", "knowledgeBases", "datasets", "tools"];

const TAB_LABEL: Record<SessionResourceTab, string> = {
  skills: "chat.resources.tab.skills",
  knowledgeBases: "chat.resources.tab.knowledgeBases",
  datasets: "chat.resources.tab.datasets",
  tools: "chat.resources.tab.tools",
};

const TAB_ICON: Record<SessionResourceTab, typeof Wrench> = {
  skills: Wrench,
  knowledgeBases: BookOpen,
  datasets: Database,
  tools: Package,
};

const EMPTY_LABEL: Record<SessionResourceTab, string> = {
  skills: "chat.resources.empty.skills",
  knowledgeBases: "chat.resources.empty.knowledgeBases",
  datasets: "chat.resources.empty.datasets",
  tools: "chat.resources.empty.tools",
};

function getCategoryLabel(item: { id: string; category?: string }): string {
  if (item.category) return item.category.replace(/_/g, " ");
  const parts = item.id.split("/");
  return parts.length > 1 ? parts.slice(0, -1).join("/").replace(/_/g, " ") : "";
}

function fullDescription(item: SessionResourceItem): string {
  return item.description === item.descriptionZh ? item.description : item.descriptionEn || item.description;
}

function renderResourceRow(
  item: SessionResourceItem,
  tab: SessionResourceTab,
  checked: boolean,
  disabled: boolean,
  failureReason: string | null,
  names: Map<string, number>,
  onToggle: (tab: SessionResourceTab, id: string, checked: boolean) => void,
  onOpenSettings: ((trigger?: HTMLElement) => void) | undefined,
  t: Translator,
) {
  const accessibleName = item.displayName && item.displayName !== item.name
    ? `${item.displayName} · ${item.name}` : item.name;
  const showSource = (names.get(item.name) ?? 0) > 1;
  const categoryLabel = getCategoryLabel(item);
  const versionLabel = item.version ? `v${item.version}` : null;
  const sourceLabel = item.source === "builtin"
    ? t("chat.resources.source.builtin")
    : t("chat.resources.source.installed");

  return (
    <div
      className={`session-resource-row ${disabled ? "is-disabled" : ""} ${item.runtimeState === "failed" ? "is-failed" : ""}`}
      key={item.id}
      role="listitem"
    >
      <label className="session-resource-row__choice">
        <input
          aria-description={item.displayName && item.displayName !== item.name ? fullDescription(item) : undefined}
          aria-label={showSource && categoryLabel ? `${accessibleName} · ${categoryLabel}` : accessibleName}
          checked={checked}
          data-testid={`resource-checkbox-${tab}-${item.id}`}
          disabled={disabled}
          onChange={(event) => onToggle(tab, item.id, event.target.checked)}
          type="checkbox"
        />
        <span className="session-resource-row__text">
          <span className="session-resource-row__name" title={item.name}>
            {item.displayName ?? item.name}
            {showSource && categoryLabel ? (
              <span className="session-resource-row__inline-source">
                {categoryLabel}
                {versionLabel ? ` · ${versionLabel}` : ""}
                {` · ${sourceLabel}`}
              </span>
            ) : null}
          </span>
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
          ) : tab === "tools" && item.source === "installed" ? null : (
            <small title={fullDescription(item)}>{item.description}</small>
          )}
        </span>
        {disabled && item.disabledReason && tab !== "datasets" && !failureReason ? (
          <span className="session-resource-row__unsupported-compact">{item.disabledReason}</span>
        ) : null}
      </label>
      {item.runtimeState === "failed" && onOpenSettings ? (
        <button
          className="session-resource-row__settings"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenSettings(event.currentTarget);
          }}
          type="button"
        >
          <Settings aria-hidden="true" size={14} strokeWidth={1.75} />
          {t("chat.resources.tool.openSettings")}
        </button>
      ) : null}
    </div>
  );
}

function renderSkillGroup(
  group: SessionResourceItem[],
  selection: SessionResourceSelection,
  names: Map<string, number>,
  onToggle: (tab: SessionResourceTab, id: string, checked: boolean) => void,
  onOpenSettings: ((trigger?: HTMLElement) => void) | undefined,
  t: Translator,
) {
  const result: ReactElement[] = [];
  const name = group[0]!.name;
  // Equal versions alone do not establish equal instructions.
  if (group.length > 1 && group.every(item => item.source === "builtin" && !item.contentHash)) {
    const version = group[0]!.version;
    const hash = group[0]!.definitionHash;
    if (hash && group.every(item => item.definitionHash === hash && item.version === version)) {
      const checkedCount = group.filter(item => isSelected(selection, "skills", item.id)).length;

      result.push(
        <details key={`group-${name}`} className="skill-group" role="listitem">
          <summary className="skill-group__summary">
            <span className="skill-group__name" title={name}>
              {group[0]?.displayName ?? name}
              {checkedCount > 0 ? (
                <span className="skill-group__selected-hint" aria-label={t("chat.resources.selectedCount", { count: checkedCount })}>
                  {" "}<Check aria-hidden="true" size={13} strokeWidth={1.75} />
                </span>
              ) : null}
            </span>
            <span className="skill-group__meta">
              {t("chat.resources.sourceCount", { count: group.length })}
              {version ? ` · v${version}` : ` · ${t("chat.resources.versionUnknown")}`}
              {" · "}<ChevronDown aria-hidden="true" size={13} strokeWidth={1.75} />
            </span>
          </summary>
          <div className="skill-group__content">
            <p className="skill-group__description">
              {t("chat.resources.sameDefinition")} {group[0].description}
            </p>
            {group.map(item => {
              const checked = isSelected(selection, "skills", item.id);
              const disabled = item.disabled === true;
              const categoryLabel = getCategoryLabel(item);
              const accessibleName = `${item.name} · ${categoryLabel || item.id}`;
              return (
                <label
                  key={item.id}
                  className={`skill-group__item ${disabled ? "is-disabled" : ""}`}
                >
                  <input
                    aria-label={accessibleName}
                    aria-description={fullDescription(item)}
                    checked={checked}
                    data-testid={`resource-checkbox-skills-${item.id}`}
                    disabled={disabled}
                    onChange={(event) => onToggle("skills", item.id, event.target.checked)}
                    type="checkbox"
                  />
                  <span className="skill-group__item-label" title={categoryLabel || item.id}>
                    {categoryLabel || item.id}
                  </span>
                  {checked ? <Check aria-hidden="true" size={13} strokeWidth={1.75} /> : null}
                </label>
              );
            })}
          </div>
        </details>
      );
      return result;
    }
  }

  // Multiple items with different definitions or non-builtin: render separately
  for (const item of group) {
    const checked = isSelected(selection, "skills", item.id);
    const disabled = item.disabled === true;
    const failureReason = item.runtimeState === "failed"
      ? toolFailureReason(item.runtimeError, t)
      : null;

    if (group.length > 1) {
      const categoryLabel = getCategoryLabel(item);
      const hasConflict = group.some(x => x !== item && x.definitionHash && item.definitionHash && x.definitionHash !== item.definitionHash);
      const versionLabel = item.version ? `v${item.version}` : t("chat.resources.versionUnknown");

      result.push(
        <label
          className={`session-resource-row ${disabled ? "is-disabled" : ""}`}
          key={item.id}
          role="listitem"
          title={`${item.name} · ${item.id}`}
        >
          <input
            aria-label={`${item.name} · ${categoryLabel}`}
            checked={checked}
            data-testid={`resource-checkbox-skills-${item.id}`}
            disabled={disabled}
            onChange={(event) => onToggle("skills", item.id, event.target.checked)}
            type="checkbox"
          />
          <span className="session-resource-row__text">
            <span className="session-resource-row__name">
              {item.displayName ?? item.name}
              <span className="session-resource-row__inline-source">
                {categoryLabel}
                {versionLabel ? ` · ${versionLabel}` : ""}
                {hasConflict ? ` · ${t("chat.resources.differentDefinition")}` : ""}
              </span>
            </span>
            <small title={fullDescription(item)}>{item.description}</small>
          </span>
          {checked ? <Check aria-hidden="true" className="session-resource-row__check" size={14} strokeWidth={1.75} /> : null}
        </label>
      );
    } else {
      result.push(renderResourceRow(item, "skills", checked, disabled, failureReason, names, onToggle, onOpenSettings, t));
    }
  }

  return result;
}

/**
 * One row for built-in copies proven identical (same name, library, explicit
 * version and contentHash). Full categories remain accessible via the title
 * and the control label without displacing the version and category count.
 */
function renderMergedSkillRow(
  choice: SkillChoice,
  selection: SessionResourceSelection,
  onToggle: (tab: SessionResourceTab, id: string, checked: boolean) => void,
  t: Translator,
) {
  const item = choice.item;
  const checked = isSkillChoiceSelected(choice, selection.skillIds);
  const disabled = item.disabled === true;
  const categories = [...new Set(
    choice.members.map((member) => getCategoryLabel(member)).filter(Boolean),
  )];
  const categoryText = categories.join(" · ");
  const accessibleName = [...new Set([item.displayName, item.name, categoryText].filter(Boolean))].join(" · ");
  const versionLabel = item.version ? `v${item.version}` : t("chat.resources.versionUnknown");

  return (
    <label
      className={`session-resource-row ${disabled ? "is-disabled" : ""}`}
      key={item.id}
      role="listitem"
    >
      <input
        aria-label={accessibleName}
        aria-description={fullDescription(item)}
        checked={checked}
        data-testid={`resource-checkbox-skills-${item.id}`}
        disabled={disabled}
        onChange={(event) => onToggle("skills", item.id, event.target.checked)}
        type="checkbox"
      />
      <span className="session-resource-row__text">
        <span className="session-resource-row__name" title={accessibleName}>
          {item.displayName ?? item.name}
          <span className="session-resource-row__inline-source">
            {versionLabel}
            {` · ${t("chat.resources.categoryCount", { count: choice.ids.length })}`}
          </span>
        </span>
        <small title={fullDescription(item)}>{item.description}</small>
      </span>
      {checked ? <Check aria-hidden="true" className="session-resource-row__check" size={14} strokeWidth={1.75} /> : null}
    </label>
  );
}

/**
 * Skills render as shared choices: proven-identical copies collapse to one
 * row, everything else flows through the legacy name grouping unchanged.
 */
function renderSkillChoices(
  choices: SkillChoice[],
  selection: SessionResourceSelection,
  names: Map<string, number>,
  onToggle: (tab: SessionResourceTab, id: string, checked: boolean) => void,
  onOpenSettings: ((trigger?: HTMLElement) => void) | undefined,
  t: Translator,
) {
  const byName = new Map<string, SessionResourceItem[]>();
  for (const { merged, item } of choices) {
    if (merged) continue;
    const group = byName.get(item.name);
    if (group) group.push(item);
    else byName.set(item.name, [item]);
  }
  const result: ReactElement[] = [];
  for (const choice of choices) {
    if (choice.merged) {
      result.push(renderMergedSkillRow(choice, selection, onToggle, t));
    } else {
      const group = byName.get(choice.item.name);
      if (!group) continue;
      byName.delete(choice.item.name);
      result.push(...renderSkillGroup(group, selection, names, onToggle, onOpenSettings, t));
    }
  }
  return result;
}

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
  // Selection is restored only when the whole catalog has settled. An early
  // edit would replace stored choices from tabs that are still in flight.
  const available = catalogItemsForTab(catalog, tab);
  const tabItems = catalog.loading ? available.map(item => ({ ...item, disabled: true })) : available;
  const change: typeof onToggle = (...args) => { if (!catalog.loading) onToggle(...args); };
  const items = tab === "skills" ? tabItems : filterResourceItems(tabItems, query);
  // Choices come from the full tab, not the filtered rows, so a merged row
  // can still be found through a hidden member's category, alias or either
  // language's description.
  const skillChoices = tab === "skills" ? filterSkillChoices(groupSkillChoices(tabItems), query) : [];
  const count = selectedResourceCount(selection, catalog.skills);
  const waiting = !tabItems.length && !catalog.errors[tab] && catalog.loading;
  const noResults = query.trim() && tabItems.length ? "chat.resources.noMatches" : EMPTY_LABEL[tab];
  // Names can coincide across installations or within a built-in category.
  // Count before filtering so the distinguishing label survives a search.
  const names = new Map<string, number>();
  for (const item of tabItems) {
    names.set(item.name, (names.get(item.name) ?? 0) + 1);
  }

  return (
    <div
      aria-label={t("chat.resources.title")}
      className="session-resources-panel session-resources-panel--clean"
      data-testid="session-resources-panel"
      role="dialog"
    >
      <header className="session-resources-panel__header">
        <strong>{t("chat.resources.title")}</strong>
        <button
          aria-label={t("chat.resources.close")}
          className="session-resources-panel__close"
          onClick={onClose}
          title={t("chat.resources.close")}
          type="button"
        >
          <X aria-hidden="true" size={16} strokeWidth={1.75} />
        </button>
      </header>

      <p className="session-resources-hint">
        {t(tab === "datasets" ? "chat.resources.unsupported" :
          tab === "tools" ? "chat.resources.toolScope" :
          tab === "knowledgeBases" ? "chat.resources.knowledgeScope" : "chat.resources.hint")}
      </p>

      <div aria-label={t("chat.resources.title")} className="session-resources-tabs" role="tablist">
        {TABS.map((item) => {
          const Icon = TAB_ICON[item];
          return (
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
              <Icon aria-hidden="true" size={14} strokeWidth={1.75} />
              {t(TAB_LABEL[item])}
            </button>
          );
        })}
      </div>

      <label className="session-resources-search">
        <Search aria-hidden="true" size={14} strokeWidth={1.75} />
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

      <div className="session-resources-list" role="list" aria-busy={catalog.loading}
        onClickCapture={catalog.loading ? (e) => { e.preventDefault(); e.stopPropagation(); } : undefined}
        onKeyDownCapture={catalog.loading ? (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); }
        } : undefined}>
        {!tabItems.length && catalog.errors[tab] ? null : waiting ? (
          <div role="status">
            <span className="sr-only">{t("chat.resources.loading")}</span>
            <LoadingShape kind="resources" />
          </div>
        ) : tab === "skills" ? (
          skillChoices.length === 0 ? (
            <p className="session-resources-empty" role="status">{t(noResults)}</p>
          ) : renderSkillChoices(skillChoices, selection, names, change, catalog.loading ? undefined : onOpenSettings, t)
        ) : items.length === 0 ? (
          <p className="session-resources-empty" role="status">{t(noResults)}</p>
        ) : items.map((item) => {
          const checked = isSelected(selection, tab, item.id);
          const disabled = item.disabled === true || tab === "datasets";
          const failureReason = item.runtimeState === "failed"
            ? toolFailureReason(item.runtimeError, t)
            : null;
          return renderResourceRow(item, tab, checked, disabled, failureReason, names, change, catalog.loading ? undefined : onOpenSettings, t);
        })}
      </div>

      <footer className="session-resources-panel__footer">
        <span>{catalog.loading ? t("chat.resources.loading") : t("chat.resources.selectedCount", { count })}</span>
        <button disabled={catalog.loading || count === 0} onClick={catalog.loading ? undefined : onClear} type="button">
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
  return <ChevronDown aria-hidden="true" size={13} strokeWidth={1.75} />;
}
