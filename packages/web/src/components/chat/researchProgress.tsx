import type { ChatMessage } from "../../contracts/backend";
import type { RenderItem } from "../../contexts/messageGroups";
import { deliveryToolLabelKey } from "../session/traceLayout";

/**
 * 从工具调用推断当前科研阶段。返回 i18n 键或 null。
 * 只基于实际已发生的工具调用和状态，不猜测未执行的操作。
 */
export function inferResearchPhase(
  items: RenderItem[],
  streaming: boolean,
): string | null {
  const steps: ChatMessage[] = [];
  let awaitingAnswer = false;
  const collect = (item: RenderItem) => {
    if (item.type === "single" && item.message.kind === "ask_user") {
      const status = item.message.askUser?.status ?? "pending";
      if (status === "pending") awaitingAnswer = true;
    }
    if (item.type === "activity") {
      steps.push(...item.steps);
    } else if (item.type === "expertGroup") {
      item.items.forEach(collect);
    }
  };
  items.forEach(collect);
  if (awaitingAnswer) return "chat.research.awaitingAnswer";

  if (steps.length === 0) return null;

  interface ToolCall {
    agent: string;
    name: string;
    params: string;
    status: "completed" | "failed" | "interrupted" | "running";
  }
  const toolCalls: ToolCall[] = [];

  for (const step of steps) {
    if (step.kind !== "tool" || !step.toolName) continue;
    const agent = step.agent || "principal";
    const name = step.toolName;

    let params = "";
    try {
      const input = step.toolInput;
      if (typeof input === "object" && input) {
        const rec = input as Record<string, unknown>;
        if (name === "skill_search") {
          const rawKeywords = rec.keywords;
          const keywords = (Array.isArray(rawKeywords)
            ? rawKeywords.join(",")
            : String(rawKeywords ?? "")).toLowerCase().trim();
          const skillName = rec.skill_name ? String(rec.skill_name).trim() : "";
          const mode = rec.mode === "browse" ? "browse" : "query";

          if (keywords || skillName) {
            const normalizedParams: Record<string, unknown> = {
              keywords,
              mode,
            };
            if (skillName) normalizedParams.skillName = skillName;
            if (rec.topk !== undefined) normalizedParams.topk = rec.topk;
            for (const key of Object.keys(rec)) {
              if (!["keywords", "skill_name", "mode", "topk"].includes(key)) {
                normalizedParams[key] = rec[key];
              }
            }
            params = JSON.stringify(normalizedParams);
          }
        } else {
          params = JSON.stringify(input);
        }
      }
    } catch {}

    let status: ToolCall["status"];
    if (step.toolStatus === "completed") status = "completed";
    else if (step.toolStatus === "failed") status = "failed";
    else if (step.toolStatus === "interrupted") status = "interrupted";
    else if (step.streaming || !step.toolStatus) status = "running";
    else continue;

    toolCalls.push({ agent, name, params, status });
  }

  const unresolvedFailures = new Set<string>();
  let hasRecovered = false;

  for (let i = 0; i < toolCalls.length; i++) {
    const call = toolCalls[i];

    if (call.status === "failed" || call.status === "interrupted") {
      if (call.params) {
        const key = `${call.agent}:${call.name}:${call.params}`;
        unresolvedFailures.add(key);
      } else {
        const key = `${call.agent}:${call.name}:index-${i}`;
        unresolvedFailures.add(key);
      }
    } else if (call.status === "completed" && call.params) {
      const key = `${call.agent}:${call.name}:${call.params}`;
      if (unresolvedFailures.delete(key)) {
        hasRecovered = true;
      }
    }
  }

  if (!streaming) {
    return (hasRecovered && unresolvedFailures.size === 0) ? "chat.research.recovered" : null;
  }

  let lastToolIndex = -1;
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    if (toolCalls[i]) {
      lastToolIndex = i;
      break;
    }
  }
  if (lastToolIndex < 0) return null;

  const lastCall = toolCalls[lastToolIndex];
  const lastStep = steps.filter(s => s.kind === "tool" && s.toolName === lastCall.name).pop();
  if (!lastStep) return null;

  const name = lastCall.name;
  const isRunning = lastCall.status === "running";
  const lastKey = lastCall.params
    ? `${lastCall.agent}:${lastCall.name}:${lastCall.params}`
    : `${lastCall.agent}:${lastCall.name}:index-${lastToolIndex}`;
  const isFailed = unresolvedFailures.has(lastKey);

  if (isFailed && !isRunning) return "chat.research.toolFailed";
  if (hasRecovered && unresolvedFailures.size === 0 && !isRunning) return "chat.research.recovered";

  const delivery = deliveryToolLabelKey(name);
  if (delivery) return isRunning ? delivery : null;
  if (name === "skill_search") return isRunning ? "chat.research.searchingSkills" : null;
  if (name === "search_papers_local") {
    if (isRunning) return "chat.research.searchingPapers";
    if (lastStep.toolStatus === "completed") {
      const result = lastStep.toolResult;
      const resultStr = typeof result === "string" ? result : JSON.stringify(result || "");
      if (/(知识库.*还没建好|知识库.*尚未构建|not\s+built|not\s+indexed|hasn't\s+been\s+built|not\s+yet\s+indexed)/i.test(resultStr)) {
        return "chat.research.knowledgeUnavailable";
      }
    }
    return null;
  }
  if (name === "get_domain_knowledge_local") {
    if (isRunning) return "chat.research.queryingKnowledge";
    if (lastStep.toolStatus === "completed") {
      const result = lastStep.toolResult;
      const resultStr = typeof result === "string" ? result : JSON.stringify(result || "");
      if (/(知识库.*还没建好|知识库.*尚未构建|not\s+built|not\s+indexed|hasn't\s+been\s+built|not\s+yet\s+indexed)/i.test(resultStr)) {
        return "chat.research.knowledgeUnavailable";
      }
    }
    return null;
  }
  if (name === "dispatch_task") return isRunning ? "chat.research.delegating" : null;
  if (name === "complete_task" || name === "submit_result") return isRunning ? "chat.research.delivering" : null;
  if (name.startsWith("mcp__") && name.includes("__search")) return isRunning ? "chat.research.searching" : null;
  if (name.includes("write_file") || name.includes("create") || name.includes("generate")) return isRunning ? "chat.research.generating" : null;

  return isRunning ? "chat.research.processing" : null;
}
