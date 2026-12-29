/**
 * Pure state helpers for the in-conversation resource picker. The panel and the
 * composer stay thin; these functions own the "undefined means inherit" rule,
 * selection toggles, and the built-in tool narrowing that the runtime enforces.
 */
import type {
  McpServerEntry,
  Session,
  SessionBuiltinToolId,
  SessionResources,
  ToolToggles,
} from "../../contracts/backend";
import { countSelectedSkillIds, groupSkillChoices, type SkillChoice } from "./skillChoices";

export type SessionResourceTab = "skills" | "knowledgeBases" | "datasets" | "tools";

/** Lifecycle of the runtime probe behind the external-tool rows. */
export type ToolRuntimePhase = "idle" | "loading" | "ready" | "unavailable";

export interface ToolRuntimeServer {
  state: "ready" | "failed";
  error?: string;
}

export interface ToolRuntimeStatus {
  phase: ToolRuntimePhase;
  /** Keyed by configured server name; only `ready`/`failed` rows matter. */
  servers?: Record<string, ToolRuntimeServer>;
}

export interface SessionResourceItem {
  id: string;
  name: string;
  /** Localized title only. Grouping and requests keep the original name and id. */
  displayName?: string;
  description: string;
  source: "builtin" | "installed";
  /** Disabled rows are visible but cannot be selected. */
  disabled?: boolean;
  /** Shown next to a disabled row, e.g. "暂不支持按对话选择". */
  disabledReason?: string;
  /**
   * External tools only: runtime observation of this server. `failed` rows can
   * still be selected already; they stay in the composer chips with a status
   * dot so the user sees why the tool stopped working.
   */
  runtimeState?: "failed" | "connecting";
  /** Raw runtime error, translated to a short reason at render time. */
  runtimeError?: string;
  version?: string;
  definitionHash?: string;
  /**
   * Backend proof over the full instruction tree, present only for built-in
   * entries confirmed identical in this pilot. Never displayed.
   */
  contentHash?: string;
  category?: string;
  library?: string;
  /** Raw English text for cross-language search; `description` is display text. */
  descriptionEn?: string;
  /** Raw Chinese text for cross-language search. */
  descriptionZh?: string;
  /** Alternate names the method answers to; searched, never displayed. */
  aliases?: string[];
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

/**
 * Project saved MCP configuration plus the runtime's observed state into the
 * picker rows. A failed server stays in the list but cannot be selected; a
 * connecting server is temporarily locked. An unavailable status probe (or a
 * server the probe did not report) leaves the row untouched so a status outage
 * never disables every tool.
 */
export function mcpResourceItems(
  entries: McpServerEntry[],
  runtime: ToolRuntimeStatus = { phase: "idle" },
): SessionResourceItem[] {
  return entries.map((entry) => {
    const address = entry.type === "stdio" ? entry.command : entry.url;
    const item: SessionResourceItem = {
      id: entry.name,
      name: entry.name,
      description: [entry.type ?? "stdio", address].filter(Boolean).join(" · ") || "外部工具",
      source: "installed",
    };
    if (runtime.phase === "loading") {
      return { ...item, disabled: true, runtimeState: "connecting" };
    }
    if (runtime.phase !== "ready") return item;
    const observed = runtime.servers?.[entry.name];
    if (observed?.state === "failed") {
      return { ...item, disabled: true, runtimeState: "failed", runtimeError: observed.error };
    }
    return item;
  });
}

export type ToolFailureReasonKey = "refused" | "timeout" | "missing" | "auth";

/**
 * Keep the cause user-readable: the four common transport failures become one
 * short phrase each, while anything else falls back to the first line of the
 * runtime error (never a stack trace).
 */
export function toolFailureReasonKey(error: string | undefined): ToolFailureReasonKey | null {
  const text = error ?? "";
  if (/ENOENT|command not found|no such file/i.test(text)) return "missing";
  if (/ECONNREFUSED|connection refused/i.test(text)) return "refused";
  if (/ETIMEDOUT|timed out|timeout/i.test(text)) return "timeout";
  if (/(?:\b401\b|\b403\b|unauthori[sz]ed|forbidden|auth(?:entication)? failed|invalid (?:api )?key)/i.test(text)) return "auth";
  return null;
}

export function toolFailureReason(
  error: string | undefined,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const key = toolFailureReasonKey(error);
  if (key) return t(`chat.resources.tool.reason.${key}`);

  const text = error ?? "";
  if (/(?:fetch\s+failed|failed\s+to\s+fetch)/i.test(text)) {
    return t("chat.resources.genericConnectionError");
  }

  const firstLine = (error ?? "").split(/\r?\n/, 1)[0].trim();
  if (!firstLine) return t("chat.resources.tool.reason.unknown");
  return firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine;
}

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

/**
 * Toggle a picker row with the catalog in scope. Proven-identical built-in
 * skill copies share one row: a fresh check stores exactly one real id (the
 * row's own), an uncheck clears every equivalent stored id in this single
 * update, and unrelated selections stay untouched. Stored legacy ids are
 * never rewritten on their own — only an explicit click reshapes them.
 */
export function toggleCatalogResource(
  selection: SessionResourceSelection,
  tab: SessionResourceTab,
  id: string,
  checked: boolean,
  catalog: SessionResourceCatalog,
): SessionResourceSelection {
  if (tab !== "skills") return toggleResource(selection, tab, id, checked);
  const choice = groupSkillChoices(catalog.skills).find((entry) => entry.ids.includes(id));
  if (!choice?.merged) return toggleResource(selection, tab, id, checked);
  const equivalent = new Set(choice.ids);
  const rest = selection.skillIds.filter((value) => !equivalent.has(value));
  return { ...selection, skillIds: checked ? [...rest, id] : rest };
}

/** Clear the four scoped resource kinds; built-in switches are separate. */
export function clearResources(selection: SessionResourceSelection): SessionResourceSelection {
  return { ...emptyResourceSelection(), ...(selection.builtinToolIds ? { builtinToolIds: selection.builtinToolIds } : {}) };
}

export function selectedResourceCount(
  selection: SessionResourceSelection,
  skills?: SessionResourceItem[],
): number {
  const skillCount = skills
    ? countSelectedSkillIds(selection.skillIds, skills)
    : selection.skillIds.length;
  return skillCount
    + selection.knowledgeBaseIds.length
    + selection.datasetIds.length
    + selection.toolIds.length;
}

/** Chips for the composer. Order is stable: skills, KB, datasets, tools. */
export function selectedResourceChips(
  selection: SessionResourceSelection,
  catalog: SessionResourceCatalog,
): Array<{
  key: string;
  id: string;
  name: string;
  tab: SessionResourceTab;
  runtimeState?: "failed";
  runtimeError?: string;
}> {
  const out: Array<{
    key: string;
    id: string;
    name: string;
    tab: SessionResourceTab;
    runtimeState?: "failed";
    runtimeError?: string;
  }> = [];

  // Detect name conflicts across the visible skill choices to add category
  // disambiguation; a proven-identical group is one visible choice, so it
  // counts once.
  const skillChoices = groupSkillChoices(catalog.skills);
  const skillChoiceById = new Map<string, SkillChoice>();
  for (const choice of skillChoices) {
    for (const id of choice.ids) skillChoiceById.set(id, choice);
  }
  const skillNameCounts = new Map<string, number>();
  for (const choice of skillChoices) {
    skillNameCounts.set(choice.item.name, (skillNameCounts.get(choice.item.name) ?? 0) + 1);
  }
  const emittedMerged = new Set<SkillChoice>();

  for (const tab of ["skills", "knowledgeBases", "datasets", "tools"] as const) {
    const items = catalogForTab(catalog, tab);
    for (const storedId of idsForTab(selection, tab)) {
      let id = storedId;
      let item = items.find((entry) => entry.id === storedId);
      if (tab === "skills") {
        const choice = skillChoiceById.get(storedId);
        if (choice?.merged) {
          // One chip per equivalent group no matter how many legacy ids are
          // stored; removing it clears the whole group in one update.
          if (emittedMerged.has(choice)) continue;
          emittedMerged.add(choice);
          id = choice.item.id;
          item = choice.item;
        }
      }
      // Datasets are never selectable. A tool that was selected before it
      // failed stays visible so its chip can carry the failure dot.
      if (item?.disabled && !item.runtimeState) continue;

      let displayName = item?.displayName ?? item?.name ?? id;
      // Add category suffix for conflicting skill names
      if (tab === "skills" && item && (skillNameCounts.get(item.name) ?? 0) > 1 && item.category) {
        const formattedCategory = item.category.replace(/_/g, ' ');
        displayName = `${displayName} (${formattedCategory})`;
      }

      out.push({
        key: `${tab}:${id}`,
        id,
        name: displayName,
        tab,
        ...(item?.runtimeState === "failed"
          ? { runtimeState: "failed" as const, runtimeError: item.runtimeError }
          : {}),
      });
    }
  }
  return out;
}

/** Number of chips shown before the composer adds a "+N" toggle. */
export const MAX_VISIBLE_RESOURCE_CHIPS = 6;

function availableIds(items: SessionResourceItem[]): string[] {
  // A runtime-disabled tool still belongs to the configured set: a legacy
  // session that stored every id should keep "all available" semantics when
  // one server fails, instead of turning into a wall of chips.
  return items
    .filter((item) => !item.disabled || item.runtimeState !== undefined)
    .map((item) => item.id);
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
 * are omitted rather than sent as `[]`: the runtime now reads both forms as
 * "everything available", but omitting keeps the payload free of fields that
 * carry no narrowing.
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
  return items.filter((item) =>
    `${item.name} ${item.description} ${item.id} ${item.category ?? ""} ${item.version ?? ""}`.toLocaleLowerCase().includes(normalized)
  );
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
