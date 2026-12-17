/**
 * Extract meaningful short summaries from task/result content for UI display.
 */

export interface TaskPreview {
  /** Short summary suitable for inline display */
  summary: string;
  /** Full original content */
  full: string;
  /** Whether the content is long enough to warrant expansion UI */
  needsExpansion: boolean;
}

const SYSTEM_PREFIXES = [
  "You are",
  "System:",
  "Role:",
  "Context:",
  "Instruction:",
  "Assistant:",
  "Task:",
  "##",
  "---",
];

/**
 * Check if content looks like system/technical instructions rather than user-facing task.
 */
function looksLikeSystemInstruction(text: string): boolean {
  const trimmed = text.trim();
  return SYSTEM_PREFIXES.some(prefix => trimmed.startsWith(prefix));
}

/**
 * Extract first meaningful sentence from multi-line content.
 */
function extractFirstMeaningfulSentence(content: string): string | null {
  const lines = content.split("\n").map(l => l.trim()).filter(l => l);

  for (const line of lines) {
    // Skip headers, system prompts, and metadata
    if (line.startsWith("#") || line.endsWith(":") || looksLikeSystemInstruction(line)) {
      continue;
    }
    // Found a substantial line
    if (line.length > 10) {
      return line.length > 95 ? `${line.slice(0, 92)}…` : line;
    }
  }
  return null;
}

/**
 * Fallback role-based task description for Chinese UI when content is English system prompt.
 */
function getRoleFallback(agentName: string, isChinese: boolean, isResult: boolean): string {
  if (!isChinese) return "";

  if (isResult) {
    return "查看助手回复";
  }

  // Map common agent roles to Chinese task descriptions
  const roleMap: Record<string, string> = {
    "experiment-assistant": "设计分析方案",
    "verification-assistant": "核对方法和依据",
    "code-assistant": "编写与检查分析代码",
    "literature-assistant": "查找相关文献",
  };

  return roleMap[agentName] || "执行任务";
}

/**
 * Determine if UI is in Chinese based on a sample translation.
 */
export function isChineseUI(sampleTranslation: string): boolean {
  // Check if the translation contains Chinese characters
  return /[一-龥]/.test(sampleTranslation);
}

/**
 * Generate task preview with smart extraction and fallback.
 */
export function getTaskPreview(
  content: string,
  agentName: string,
  isChinese: boolean,
  isResult = false,
): TaskPreview {
  const trimmed = content.trim();
  const lines = trimmed.split("\n").filter(l => l.trim());

  // Short single-line content: use as-is
  if (lines.length === 1 && trimmed.length <= 95) {
    return {
      summary: trimmed,
      full: trimmed,
      needsExpansion: false,
    };
  }

  // Long or multi-line content
  const needsExpansion = lines.length > 1 || trimmed.length > 95;

  // Try to extract meaningful first sentence
  const extracted = extractFirstMeaningfulSentence(trimmed);

  if (extracted) {
    return {
      summary: extracted,
      full: trimmed,
      needsExpansion,
    };
  }

  // All lines look like system instructions and UI is Chinese: use role fallback
  if (isChinese && looksLikeSystemInstruction(trimmed)) {
    const fallback = getRoleFallback(agentName, isChinese, isResult);
    return {
      summary: fallback,
      full: trimmed,
      needsExpansion: true,
    };
  }

  // Default: truncate first line
  const firstLine = lines[0] || trimmed;
  const summary = firstLine.length > 95 ? `${firstLine.slice(0, 92)}…` : firstLine;

  return {
    summary,
    full: trimmed,
    needsExpansion,
  };
}
