import type { TranslateVars } from "../../i18n/translate";

export type Translator = (key: string, vars?: TranslateVars) => string;

/**
 * Presentation-only agent label. Role ids stay `principal` everywhere on the
 * wire and in state; people see the product name instead of an internal role.
 */
export function displayAgentName(agent: string | undefined, t: Translator): string {
  if (!agent) return "";
  if (/^bp-review-/i.test(agent.trim()) || agent === "independent-review") return t("chat.agent.auditor");
  if (agent === "principal") return t("chat.agent.principal");
  if (agent === "trace") return t("chat.agent.trace");
  return agent;
}

/** Localized workspace role. Signatures and external identifiers use displayAgentName. */
export function workspaceAgentName(agent: string | undefined, t: Translator): string {
  if (!agent) return "";
  if (["librarian", "experimentalist", "engineer", "writer", "auditor"].includes(agent)) {
    return t(`chat.agent.${agent}`);
  }
  return displayAgentName(agent, t);
}
