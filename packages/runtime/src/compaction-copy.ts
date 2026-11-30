/**
 * User-facing copy for context-compaction system messages.
 *
 * The wire event shape stays unchanged (`system_message` with level/message/
 * details). Only the wording moves: a plain-language headline for everyone and
 * the technical token counts under the expandable details.
 */
export type CompactionPhase = "start" | "end" | "aborted" | "failed";
export type CompactionReason = "manual" | "threshold" | "overflow";

export interface CompactionCopyInput {
  phase: CompactionPhase;
  reason: CompactionReason;
  tokensBefore?: number;
  estimatedTokensAfter?: number;
  detail?: string;
}

export interface CompactionCopy {
  level: "info" | "warning";
  message: string;
  details?: string;
}

const REASON_LABEL: Record<CompactionReason, string> = {
  manual: "手动整理",
  threshold: "接近上下文上限",
  overflow: "上下文溢出",
};

function formatTokens(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.round(value).toLocaleString("en-US");
}

export function compactionCopy(input: CompactionCopyInput): CompactionCopy {
  const reason = REASON_LABEL[input.reason];
  switch (input.phase) {
    case "start":
      return {
        level: "info",
        message: "正在整理前面的对话，以便继续…",
        details: `触发方式：${reason}。`,
      };
    case "aborted":
      return {
        level: "info",
        message: "已停止整理前面的对话。",
        details: `触发方式：${reason}。`,
      };
    case "failed": {
      const detail = input.detail?.trim();
      return {
        level: "warning",
        message: "前面的对话暂时没能整理完成，可以重试或新开一段对话。",
        details: [`触发方式：${reason}。`, detail].filter(Boolean).join("\n"),
      };
    }
    case "end": {
      const before = formatTokens(input.tokensBefore);
      const after = formatTokens(input.estimatedTokensAfter);
      const counts = before && after
        ? `整理前约 ${before} tokens，整理后约 ${after} tokens。`
        : "前面的对话已整理。";
      return {
        level: "info",
        message: "已整理前面的对话，可以继续了。",
        details: `${counts}\n触发方式：${reason}。`,
      };
    }
  }
}
