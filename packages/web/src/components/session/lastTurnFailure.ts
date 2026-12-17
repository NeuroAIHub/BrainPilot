import type { ChatMessage } from "../../contracts/backend";
import { classifyProviderFailure } from "../../contexts/errorRecovery";

/**
 * 反向扫描消息列表，检测当前会话最后一轮（最近的用户提问之后）是否有主助手的终态失败。
 * 仅当主助手产生 terminal:true 且 level 为 error/fatal 的 system_message 时返回 true。
 * 子代理失败、普通警告、非终态错误不算失败。单次扫描，第一个遇到的主助手终态决定结果。
 * @returns [hasFailed, hintType]
 */
function scanLastTurnFailure(messages: readonly ChatMessage[]): [boolean, "toolName" | undefined] {
  let outcome: [boolean, "toolName" | undefined] | undefined;

  // 从尾部向前扫描，找到最后一条用户消息
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!;

    // 遇到用户消息，当前轮结束
    if (msg.role === "user") {
      return outcome ?? [false, undefined];
    }

    // 判断是否为主助手消息（agent 缺省或为 principal）
    const agent = msg.agent ?? msg.systemMessage?.agent;
    const isPrincipal = !agent || agent === "principal";
    if (!isPrincipal) continue;

    // 检查终态失败：system_message 且 terminal=true 且 error/fatal
    if (msg.kind === "system_message" && msg.systemMessage) {
      const view = msg.systemMessage;
      if (view.terminal === true && (view.level === "error" || view.level === "fatal")) {
        if (!outcome) {
          const category = classifyProviderFailure(view);
          outcome = [true, category === "toolName" ? "toolName" : undefined];
        }
        continue;
      }
    }

    // 检查成功文本响应：role=assistant 且 (kind=text 或无 kind)、非流式、非空
    if (msg.role === "assistant" && (!msg.kind || msg.kind === "text")) {
      const content = msg.content?.trim();
      if (content && !msg.streaming) {
        if (!outcome) {
          outcome = [false, undefined];
        }
      }
    }
  }

  // 没有用户提问，不能将独立诊断误报为本轮失败。
  return [false, undefined];
}

/**
 * 检测当前会话最后一轮（最近的用户提问之后）是否有主助手的终态失败。
 * 仅当主助手产生 terminal:true 且 level 为 error/fatal 的 system_message 时返回 true。
 * 子代理失败、普通警告、非终态错误不算失败。
 */
export function hasLastTurnPrincipalFailure(messages: readonly ChatMessage[]): boolean {
  return scanLastTurnFailure(messages)[0];
}

/**
 * 获取失败提示类型，用于显示简短的用户友好说明。
 * 仅针对可安全显示的分类（如工具名称验证失败）返回提示键。
 */
export function getLastTurnFailureHint(messages: readonly ChatMessage[]): "toolName" | undefined {
  return scanLastTurnFailure(messages)[1];
}
