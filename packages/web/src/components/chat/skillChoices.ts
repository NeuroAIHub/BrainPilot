/**
 * Shared derivation of "the same built-in method reachable from several
 * sources". Members collapse into one visible choice ONLY when every one is a
 * built-in entry sharing the same name, the same library, the same explicit
 * non-empty version and the same non-empty contentHash — the backend's proof
 * that the instruction trees are identical. Anything weaker (installed or
 * personal copies, a missing hash, differing content) keeps its own row, its
 * own id and the legacy per-source grouping.
 *
 * The panel, the selected count, the composer chips and the toggle path all
 * derive from `groupSkillChoices` so they can never disagree.
 */
import { getBundledSkillRevision } from "@brainpilot/protocol";
import type { SessionResourceItem } from "./sessionResources";

export interface SkillChoice {
  /** Row the user sees and toggles: the first member in catalog order. */
  item: SessionResourceItem;
  /** Every equivalent id in catalog order; `item.id` is first. */
  ids: string[];
  /** Catalog-order members; length 1 when nothing is proven identical. */
  members: SessionResourceItem[];
  /** True only for a proven-identical group collapsed to a single row. */
  merged: boolean;
}

/**
 * Presentation labels for the seven pilot built-in methods, keyed by the raw
 * `name` (the slug stays the identity for grouping, disclosure and search).
 * A label applies only to a built-in entry that ships a Chinese description;
 * installed or modified copies of the same name keep the raw name. Both
 * languages are searchable, and the raw name stays in title/aria.
 */
const BUILTIN_SKILL_LABELS: Record<string, { zh: string; en: string; preview: string }> = {
  "brain-connectivity-modeler": { zh: "脑连接比较", en: "Brain connectivity", preview: "Match regions by name and compare signed weights." },
  "erp-analysis": { zh: "事件相关电位（ERP）", en: "Event-related potentials (ERP)", preview: "Check timing before comparing EEG event windows." },
  "eeg-preprocessing-pipeline-guide": { zh: "脑电预处理", en: "EEG preprocessing", preview: "Check bad channels, filters and the EEG reference." },
  "mne-python-guide": { zh: "脑电与脑磁波形（MNE）", en: "EEG and MEG with MNE", preview: "Open EEG or MEG recordings and review event markers." },
  "fmri-preprocessing-pipeline-guide": { zh: "功能磁共振预处理", en: "fMRI preprocessing", preview: "Check image orientation, timing and preprocessing quality." },
  "fmriprep": { zh: "fMRIPrep 报告与输出", en: "fMRIPrep reports and outputs", preview: "Review each run’s report and locate files for analysis." },
  "fmri-glm-analysis-guide": { zh: "任务态 fMRI 建模（GLM）", en: "Task fMRI modeling (GLM)", preview: "Match each run to its events and check the design matrix." },
};

/** Localized row/chip label for a pilot built-in, or null to keep the raw name. */
export function builtinSkillLabel(item: SessionResourceItem, language?: string): string | null {
  if (item.source !== "builtin" || !item.descriptionZh) return null;
  const labels = BUILTIN_SKILL_LABELS[item.name];
  if (!Object.prototype.hasOwnProperty.call(BUILTIN_SKILL_LABELS, item.name) || !labels) return null;
  return language?.startsWith("zh") ? labels.zh : labels.en;
}

/** Shorten only the reviewed English text. Local edits and other sources
 * retain their own wording even if they use the same name. */
export function englishSkillPreview(item: SessionResourceItem): string | undefined {
  if (item.source !== "builtin" || item.library !== "router" || !item.descriptionZh) return;
  const edition = getBundledSkillRevision(item.id);
  if (!edition || item.version !== edition.version || !item.id.endsWith("/" + item.name)
    || item.descriptionZh !== edition.descriptionZh
    || (item.descriptionEn ?? item.description) !== edition.description) return;
  return BUILTIN_SKILL_LABELS[item.name]?.preview;
}

export function skillEquivalenceKey(item: SessionResourceItem): string | null {
  if (item.source !== "builtin") return null;
  if (!item.version || !item.contentHash) return null;
  return [item.name, item.library ?? "", item.version, item.contentHash].join("\u0000");
}

export function groupSkillChoices(items: readonly SessionResourceItem[]): SkillChoice[] {
  const membersByKey = new Map<string, SessionResourceItem[]>();
  for (const item of items) {
    const key = skillEquivalenceKey(item);
    if (!key) continue;
    const members = membersByKey.get(key);
    if (members) members.push(item);
    else membersByKey.set(key, [item]);
  }

  const choices: SkillChoice[] = [];
  const emitted = new Set<string>();
  for (const item of items) {
    const key = skillEquivalenceKey(item);
    const members = key ? membersByKey.get(key) : undefined;
    if (!key || !members || members.length < 2) {
      choices.push({ item, ids: [item.id], members: [item], merged: false });
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    choices.push({ item, ids: members.map((member) => member.id), members, merged: true });
  }
  return choices;
}

function skillSearchText(item: SessionResourceItem): string {
  const category = item.category ?? "";
  return [
    item.name,
    builtinSkillLabel(item, "zh-CN") ?? "",
    builtinSkillLabel(item, "en-US") ?? "",
    item.description,
    item.descriptionEn ?? "",
    item.descriptionZh ?? "",
    item.id,
    category,
    category.replace(/_/g, " "),
    item.version ?? "",
    englishSkillPreview(item) ?? "",
    ...(item.aliases ?? []),
  ].join(" ").toLocaleLowerCase();
}

/**
 * Filter the visible choices. A merged row matches when ANY member does, so
 * typing a hidden source's category, an alias, or the other language's
 * description still finds the single shared row.
 */
export function filterSkillChoices(
  choices: readonly SkillChoice[],
  query: string,
): SkillChoice[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [...choices];
  return choices.filter((choice) =>
    choice.members.some((member) => skillSearchText(member).includes(normalized))
  );
}

/** A merged row reads as selected when any of its equivalent ids is stored. */
export function isSkillChoiceSelected(
  choice: SkillChoice,
  selectedIds: readonly string[],
): boolean {
  return choice.ids.some((id) => selectedIds.includes(id));
}

/** Selected skills counted as visible choices: a merged group counts once. */
export function countSelectedSkillIds(
  selectedIds: readonly string[],
  items: readonly SessionResourceItem[],
): number {
  const choiceById = new Map<string, SkillChoice>();
  for (const choice of groupSkillChoices(items)) {
    for (const id of choice.ids) choiceById.set(id, choice);
  }
  const counted = new Set<SkillChoice>();
  let count = 0;
  for (const id of selectedIds) {
    const choice = choiceById.get(id);
    if (!choice?.merged) {
      count += 1;
      continue;
    }
    if (counted.has(choice)) continue;
    counted.add(choice);
    count += 1;
  }
  return count;
}
