/**
 * Pure state helpers for the in-conversation resource picker. The panel and the
 * composer stay thin; these functions own the "undefined means inherit" rule,
 * selection toggles, and the built-in tool narrowing that the runtime enforces.
 */
import type {
  Session,
  SessionBuiltinToolId,
  SessionResources,
  ToolToggles,
} from "../../contracts/backend";

export type SessionResourceTab = "skills" | "knowledgeBases" | "datasets" | "tools";

export interface SessionResourceItem {
  id: string;
  name: string;
  description: string;
  source: "builtin" | "installed";
  /** Disabled rows are visible but cannot be selected. */
  disabled?: boolean;
  /** Shown next to a disabled row, e.g. "暂不支持按对话选择". */
  disabledReason?: string;
}

export interface SessionResourceCatalog {
  skills: SessionResourceItem[];
  knowledgeBases: SessionResourceItem[];
  datasets: SessionResourceItem[];
  tools: SessionResourceItem[];
  loading: boolean;
  /** Non-fatal per-kind load failure; the rest of the picker still works. */
  errors: Partial<Record<SessionResourceTab, string>>;
}

export interface SessionResourceSelection {
  skillIds: string[];
  knowledgeBaseIds: string[];
  datasetIds: string[];
  toolIds: string[];
  /** undefined = follow Settings; a list can only narrow those switches. */
  builtinToolIds?: SessionBuiltinToolId[];
}

export const EMPTY_RESOURCE_CATALOG: SessionResourceCatalog = {
  skills: [],
  knowledgeBases: [],
  datasets: [],
  tools: [],
  loading: false,
  errors: {},
};

export function emptyResourceSelection(): SessionResourceSelection {
  return { skillIds: [], knowledgeBaseIds: [], datasetIds: [], toolIds: [] };
}

function idsForTab(selection: SessionResourceSelection, tab: SessionResourceTab): string[] {
  switch (tab) {
    case "skills": return selection.skillIds;
    case "knowledgeBases": return selection.knowledgeBaseIds;
    case "datasets": return selection.datasetIds;
    case "tools": return selection.toolIds;
  }
}

function withIds(
  selection: SessionResourceSelection,
  tab: SessionResourceTab,
  ids: string[],
): SessionResourceSelection {
  switch (tab) {
    case "skills": return { ...selection, skillIds: ids };
    case "knowledgeBases": return { ...selection, knowledgeBaseIds: ids };
    case "datasets": return { ...selection, datasetIds: ids };
    case "tools": return { ...selection, toolIds: ids };
  }
}

function catalogForTab(catalog: SessionResourceCatalog, tab: SessionResourceTab): SessionResourceItem[] {
  switch (tab) {
    case "skills": return catalog.skills;
    case "knowledgeBases": return catalog.knowledgeBases;
    case "datasets": return catalog.datasets;
    case "tools": return catalog.tools;
  }
}

export function isSelected(
  selection: SessionResourceSelection,
  tab: SessionResourceTab,
  id: string,
): boolean {
  return idsForTab(selection, tab).includes(id);
}

/** Toggle one row. Disabled kinds (datasets today) are never mutated. */
export function toggleResource(
  selection: SessionResourceSelection,
  tab: SessionResourceTab,
  id: string,
  checked: boolean,
): SessionResourceSelection {
  if (tab === "datasets") return selection;
  const current = idsForTab(selection, tab);
  const next = checked
    ? [...current.filter((value) => value !== id), id]
    : current.filter((value) => value !== id);
  return withIds(selection, tab, next);
}

/** Clear the four scoped resource kinds; built-in switches are separate. */
export function clearResources(selection: SessionResourceSelection): SessionResourceSelection {
  return { ...emptyResourceSelection(), ...(selection.builtinToolIds ? { builtinToolIds: selection.builtinToolIds } : {}) };
}

export function selectedResourceCount(selection: SessionResourceSelection): number {
  return selection.skillIds.length
    + selection.knowledgeBaseIds.length
    + selection.datasetIds.length
    + selection.toolIds.length;
}

/** Chips for the composer. Order is stable: skills, KB, datasets, tools. */
export function selectedResourceChips(
  selection: SessionResourceSelection,
  catalog: SessionResourceCatalog,
): Array<{ key: string; id: string; name: string; tab: SessionResourceTab }> {
  const out: Array<{ key: string; id: string; name: string; tab: SessionResourceTab }> = [];
  for (const tab of ["skills", "knowledgeBases", "datasets", "tools"] as const) {
    const items = catalogForTab(catalog, tab);
    for (const id of idsForTab(selection, tab)) {
      const item = items.find((entry) => entry.id === id);
      if (item?.disabled) continue;
      out.push({ key: `${tab}:${id}`, id, name: item?.name ?? id, tab });
    }
  }
  return out;
}

/** Number of chips shown before the composer adds a "+N" toggle. */
export const MAX_VISIBLE_RESOURCE_CHIPS = 6;

function availableIds(items: SessionResourceItem[]): string[] {
  return items.filter((item) => !item.disabled).map((item) => item.id);
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * A stored kind is a narrowing only when it is a non-empty proper subset of the
 * items available today. Omitted, empty, and "all available" all mean inherit.
 * This is what makes a legacy session that was saved with every item selected
 * (the old default) show no chips instead of a wall of them.
 */
function narrowedIds(explicit: string[] | undefined, items: SessionResourceItem[]): string[] {
  if (!explicit || explicit.length === 0) return [];
  const unique = [...new Set(explicit)];
  if (sameIdSet(unique, availableIds(items))) return [];
  return unique;
}

/**
 * Materialize a session's stored scope against the catalog. The composer and
 * the request layer share one rule: an empty list means "everything available"
 * for that kind, never "none". Only an explicit narrowing produces chips or a
 * request field.
 */
export function selectionFromResources(
  resources: SessionResources | undefined,
  catalog: SessionResourceCatalog,
): SessionResourceSelection {
  return {
    skillIds: narrowedIds(resources?.skillIds, catalog.skills),
    knowledgeBaseIds: narrowedIds(resources?.knowledgeBaseIds, catalog.knowledgeBases),
    datasetIds: narrowedIds(resources?.datasetIds, catalog.datasets),
    toolIds: narrowedIds(resources?.toolIds, catalog.tools),
    ...(resources?.builtinToolIds !== undefined ? { builtinToolIds: [...resources.builtinToolIds] } : {}),
  };
}

/** Session switch / refresh entry point. */
export function selectionFromSession(
  session: Session | null | undefined,
  catalog: SessionResourceCatalog,
): SessionResourceSelection {
  return selectionFromResources(session?.resources, catalog);
}

/**
 * Only send a scope the user actually narrowed; otherwise inherit. Empty kinds
 * are omitted, never sent as `[]`: the runtime reads a present empty array as
 * "none of this kind" (protocol/src/domain.ts) while an omitted field inherits
 * everything available.
 */
export function resourcesForRequest(
  selection: SessionResourceSelection,
  dirty: boolean,
): SessionResources | undefined {
  if (!dirty) return undefined;
  const out: SessionResources = {};
  if (selection.skillIds.length > 0) out.skillIds = [...selection.skillIds];
  if (selection.knowledgeBaseIds.length > 0) out.knowledgeBaseIds = [...selection.knowledgeBaseIds];
  if (selection.datasetIds.length > 0) out.datasetIds = [...selection.datasetIds];
  if (selection.toolIds.length > 0) out.toolIds = [...selection.toolIds];
  if (selection.builtinToolIds !== undefined) out.builtinToolIds = [...selection.builtinToolIds];
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Replacement body for PUT /sessions/:id. Unlike the send body this must always
 * be an object: `{}` explicitly clears every stored kind back to inherited, and
 * `{skillIds:[...]}` drops any previously stored kind that is no longer chosen.
 */
export function resourcesForUpdate(selection: SessionResourceSelection): SessionResources {
  return resourcesForRequest(selection, true) ?? {};
}

/** Split composer chips into the two-row preview plus the hidden remainder. */
export function visibleResourceChips<T>(chips: readonly T[], expanded: boolean): {
  visible: T[];
  hidden: number;
} {
  if (expanded || chips.length <= MAX_VISIBLE_RESOURCE_CHIPS) {
    return { visible: [...chips], hidden: 0 };
  }
  return {
    visible: chips.slice(0, MAX_VISIBLE_RESOURCE_CHIPS),
    hidden: chips.length - MAX_VISIBLE_RESOURCE_CHIPS,
  };
}

export function filterResourceItems(
  items: readonly SessionResourceItem[],
  query: string,
): SessionResourceItem[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [...items];
  return items.filter((item) => `${item.name} ${item.description} ${item.id}`.toLocaleLowerCase().includes(normalized));
}

export function catalogItemsForTab(
  catalog: SessionResourceCatalog,
  tab: SessionResourceTab,
): SessionResourceItem[] {
  return catalogForTab(catalog, tab);
}

const BUILTIN_TOOL_IDS: readonly SessionBuiltinToolId[] = [
  "skill_search",
  "get_domain_knowledge_local",
  "search_papers_local",
];

function toolEnabled(toggles: ToolToggles | null | undefined, name: SessionBuiltinToolId): boolean {
  return toggles?.[name] !== false;
}

/** What the tool strip should show: global state narrowed by the session. */
export function effectiveBuiltinToolIds(
  global: ToolToggles | null | undefined,
  selection: SessionResourceSelection,
): SessionBuiltinToolId[] {
  const globallyEnabled = BUILTIN_TOOL_IDS.filter((name) => toolEnabled(global, name));
  if (selection.builtinToolIds === undefined) return globallyEnabled;
  const chosen = new Set(selection.builtinToolIds);
  return globallyEnabled.filter((name) => chosen.has(name));
}

/** Toggle a built-in switch. A globally disabled tool cannot be turned on here. */
export function toggleBuiltinTool(
  selection: SessionResourceSelection,
  global: ToolToggles | null | undefined,
  name: SessionBuiltinToolId,
  checked: boolean,
): SessionResourceSelection {
  if (!toolEnabled(global, name)) return selection;
  const current = effectiveBuiltinToolIds(global, selection);
  const next = checked
    ? [...current.filter((id) => id !== name), name]
    : current.filter((id) => id !== name);
  return { ...selection, builtinToolIds: next.filter((id): id is SessionBuiltinToolId => BUILTIN_TOOL_IDS.includes(id)) };
}

export function isBuiltinToolGloballyEnabled(
  global: ToolToggles | null | undefined,
  name: SessionBuiltinToolId,
): boolean {
  return toolEnabled(global, name);
}

export const BUILTIN_TOOL_NAMES = BUILTIN_TOOL_IDS;
