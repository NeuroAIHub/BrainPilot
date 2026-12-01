import type { TranslateVars } from "../../i18n/translate";

export type Translator = (key: string, vars?: TranslateVars) => string;

/**
 * Presentation-only agent label. Role ids stay `principal` everywhere on the
 * wire and in state; people see the product name instead of an internal role.
 */
export function displayAgentName(agent: string | undefined, t: Translator): string {
  if (!agent) return "";
  if (agent === "principal") return t("chat.agent.principal");
  if (agent === "trace") return t("chat.agent.trace");
  return agent;
}
