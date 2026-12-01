import type { SystemMessageView } from "../../contracts/backend";
import type { Translator } from "./agentName";

const TOKEN_PAIR = /([\d,]+)\s*(?:→|->)\s*~?([\d,]+)\s*tokens?/i;
const FAILED = /上下文压缩失败|没能整理完成|compaction failed|could not be tidied/i;
const ABORTED = /上下文压缩已中止|已停止整理前面的对话|compaction (?:was )?aborted|stopped tidying/i;
const DONE = /上下文压缩完成|已整理前面的对话|finished compacting|has been tidied/i;
const START = /正在压缩上下文|正在整理前面的对话|compacting (?:the )?context|tidying up the earlier conversation/i;

function reasonKey(message: string): string {
  if (/上下文溢出|context overflow/i.test(message)) return "chat.compaction.reason.overflow";
  if (/手动|manual/i.test(message)) return "chat.compaction.reason.manual";
  return "chat.compaction.reason.threshold";
}

/**
 * Localized presentation for compaction system messages, including rows that
 * older runtimes persisted with engineering wording. The technical token
 * counts are kept, but only inside the expandable details.
 */
export function compactionPresentation(
  view: SystemMessageView,
  t: Translator,
): { message: string; details?: string } | null {
  const text = `${view.message}\n${view.details ?? ""}`;
  let phase: "failed" | "aborted" | "done" | "start" | null = null;
  if (FAILED.test(view.message)) phase = "failed";
  else if (ABORTED.test(view.message)) phase = "aborted";
  else if (DONE.test(view.message)) phase = "done";
  else if (START.test(view.message)) phase = "start";
  if (!phase) return null;

  const reason = t(reasonKey(text));
  const pair = TOKEN_PAIR.exec(text);
  let headline: string;
  switch (phase) {
    case "failed":
      headline = t("chat.compaction.failed");
      break;
    case "aborted":
      headline = t("chat.compaction.aborted");
      break;
    case "done":
      headline = t("chat.compaction.done");
      break;
    case "start":
      headline = t("chat.compaction.start");
      break;
  }
  const baseDetails = pair
    ? t("chat.compaction.details", { before: pair[1]!, after: pair[2]!, reason })
    : t("chat.compaction.detailsNoTokens", { reason });
  // Preserve an upstream error or other diagnostics that came with the row.
  const extra = view.details?.trim();
  return {
    message: headline,
    details: extra && !TOKEN_PAIR.test(extra) ? `${baseDetails}\n${extra}` : baseDetails,
  };
}
