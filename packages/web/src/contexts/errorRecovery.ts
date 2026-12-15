import type { ChatMessage, SystemMessageView } from "../contracts/backend";

export type ProviderFailureCategory =
  | "auth"
  | "model"
  | "noProvider"
  | "balance"
  | "rateLimit"
  | "timeout"
  | "network"
  | "context"
  | "toolName"
  | "unknown";

function failureText(view: SystemMessageView): string {
  return `${view.message}\n${view.details ?? ""}`.toLowerCase();
}

/** Classify terminal provider/run failures into product-level recovery paths. */
export function classifyProviderFailure(view: SystemMessageView): ProviderFailureCategory {
  const text = failureText(view);
  // Context budget failures are not provider/auth/network failures. Retrying
  // the same overfull conversation fails again; the recovery path is a new
  // conversation. Prefer the structured run-error code when present.
  if (
    view.code?.startsWith("CONTEXT_COMPACTION_")
    || /context compaction failed|no usable summary|context window/.test(text)
  ) return "context";
  // "No model service configured" is a setup problem, not an auth failure:
  // retrying cannot help, and the recovery action is Add Provider.
  if (/还没有模型服务|未配置.*(?:模型服务|provider)|no provider configured|no model service/.test(text)) {
    return "noProvider";
  }
  if (
    /\b402\b|insufficient[ _-]?(?:balance|quota|credit)|balance[^\n]*insufficient|余额不足|账户余额|credit balance/.test(text)
  ) return "balance";
  if (
    /\b(401|403)\b|invalid api key|api key.*(?:missing|invalid)|no api key|no provider|unauthor|forbidden|authentication|permission denied/.test(text)
  ) return "auth";
  // Tool name validation failures: 400 rejection or code 400002 with tools[n].name,
  // tools[n].function.name, or tools[n].***.name marked as invalid, missing, or required.
  // Must not match tools[n].function.parameters or other fields after name.
  // Balance and auth take precedence (checked before this).
  const toolText = text + "\n" + (view.hint ?? "").toLowerCase();
  if (
    (/\b400\b/.test(toolText) || String(view.code) === "400002" || /\bcode["']?\s*:\s*["']?400002\b/i.test(toolText))
    && /tools\[\d+\]\.(?:(?:function|\*{3})\.)?name\s+(?:is\s+)?(?:invalid|missing|required)\b/i.test(toolText)
    && !/tools\[\d+\]\.function\.parameters/.test(toolText)
  ) return "toolName";
  if (
    /unknown model|model[^\n]*(?:not found|does not exist|unavailable|unsupported|invalid|disabled)|(?:not found|unavailable)[^\n]*model|\b404\b[^\n]*model/.test(text)
  ) return "model";
  if (/\b429\b|rate.?limit|too many requests/.test(text)) return "rateLimit";
  if (/\b408\b|timeout|timed out|etimedout|deadline exceeded|超时|等太久/.test(text)) return "timeout";
  if (
    /\b5\d{2}\b|network|fetch failed|econnreset|econnrefused|enotfound|socket hang up|connection (?:error|refused|reset)|unable to connect|could not connect|service unavailable|temporarily unavailable|overload/.test(text)
  ) return "network";
  return "unknown";
}

export function providerFailureMessageKey(category: ProviderFailureCategory):
  | "chat.errorRecovery.auth"
  | "chat.errorRecovery.model"
  | "chat.errorRecovery.noProvider"
  | "chat.errorRecovery.balance"
  | "chat.errorRecovery.rateLimit"
  | "chat.errorRecovery.timeout"
  | "chat.errorRecovery.network"
  | "chat.errorRecovery.context"
  | "chat.errorRecovery.toolName"
  | "chat.errorRecovery.unknown" {
  return `chat.errorRecovery.${category}`;
}

/** The latest user prompt before an error card is the retry/edit source. */
export function findFailedPrompt(messages: readonly ChatMessage[], errorId: string): string | undefined {
  const errorIndex = messages.findIndex((message) => message.id === errorId);
  for (let index = (errorIndex >= 0 ? errorIndex : messages.length) - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "user" && message.content.trim()) return message.content;
  }
  return undefined;
}

type RecoveryDraftStore = {
  get(scopeId: string): string;
  set(scopeId: string, value: string): void;
};

/** Preserve an unrelated draft unless the user explicitly agrees to replace it. */
export function writeRecoveryDraft(
  store: RecoveryDraftStore,
  scopeId: string,
  prompt: string,
  confirmReplace: () => boolean,
): boolean {
  const existing = store.get(scopeId);
  if (
    existing.trim()
    && existing.trim() !== prompt.trim()
    && !confirmReplace()
  ) return false;
  store.set(scopeId, prompt);
  return true;
}

export function isDelegatedFailure(message: ChatMessage): boolean {
  const view = message.systemMessage;
  return message.kind === "system_message"
    && Boolean(view)
    && (view!.level === "error" || view!.level === "fatal")
    && Boolean(view!.agent)
    && view!.agent !== "principal"
    && view!.terminal === true;
}

/** A Principal answer after a specialist failure must be labelled partial. */
export function hasDelegatedFailureSinceLastUser(messages: readonly ChatMessage[]): boolean {
  let lastUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  return messages.slice(lastUserIndex + 1).some(isDelegatedFailure);
}

/** Mark an already-streaming Principal answer when the failure arrives later. */
export function markLatestPrincipalAnswerPartial(messages: ChatMessage[]): ChatMessage[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === "user") break;
    if (
      message.role === "assistant"
      && (message.agent ?? "principal") === "principal"
      && message.kind !== "tool"
      && message.kind !== "thinking"
    ) {
      if (message.partial) return messages;
      const next = [...messages];
      next[index] = { ...message, partial: true };
      return next;
    }
  }
  return messages;
}
