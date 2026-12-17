import type { ChatMessage } from "../../contracts/backend";

/**
 * Plain-language outcome for the two local retrieval tools
 * (`search_papers_local` / `get_domain_knowledge_local`).
 *
 * Researchers without an AI background need to know *what happened* — the
 * library is not built yet, the query matched nothing, the call failed, or it
 * returned results — without reading raw JSON. These helpers only classify
 * evidence that is actually present in the tool record: an unknown payload is
 * never reported as "not configured", and a completed call is never reported
 * as a global success.
 */

export type LocalRetrievalTool = "search_papers_local" | "get_domain_knowledge_local";

export type Locale = "zh-CN" | "en-US";

export type LocalRetrievalState =
  | "running"
  | "not-ready"
  | "no-match"
  | "failed"
  | "empty"
  | "completed"
  | "recovered";

export interface LocalRetrievalOutcome {
  tool: LocalRetrievalTool;
  state: LocalRetrievalState;
  /** One short line for collapsed rows. */
  short: string;
  /** What this means for the researcher. */
  impact: string;
  /** Suggested next step, or null when there is nothing to do. */
  next: string | null;
}

const LOCAL_TOOLS: ReadonlySet<string> = new Set<LocalRetrievalTool>([
  "search_papers_local",
  "get_domain_knowledge_local",
]);

export function isLocalRetrievalTool(name: string | undefined): name is LocalRetrievalTool {
  return !!name && LOCAL_TOOLS.has(name);
}

/** Specific "the library has not been built" evidence. */
const NOT_READY_PATTERNS: readonly RegExp[] = [
  /\bKB_NOT_READY\b/i,
  /知识库[^。；\n]{0,20}(还没建好|尚未构建|尚未建立|未建立|未构建|未就绪|为空)/,
  /设置\s*[→>›]\s*知识库/,
  /no\s+knowledge\s*base/i,
  /knowledge\s*base[^.\n]{0,48}(not\s+(yet\s+)?(built|indexed|ready|created)|is\s+empty|hasn't\s+been\s+built)/i,
  /library[^.\n]{0,48}(not\s+(yet\s+)?(built|indexed|ready)|is\s+empty)/i,
];

/** Explicit "no matching rows" evidence, only used when no result list exists. */
const NO_MATCH_PATTERNS: readonly RegExp[] = [
  /未找到|没有找到|无匹配|没有匹配|暂无匹配|暂无结果|没有结果/,
  /(找到|检索到|共)\s*0\s*[篇条个项]/,
  /\bno\s+(results?|matches|hits|papers?)\b/i,
  /\bnothing\s+(was\s+)?found\b/i,
  /\b0\s+(results?|matches|hits|papers?)\b/i,
];

/** Explicit failure evidence; unknown wording is never treated as unconfigured. */
const FAILURE_PATTERNS: readonly RegExp[] = [
  /"is_?error"\s*:\s*true/i,
  /"status"\s*:\s*"(error|failed)"/i,
  /\b(error|failed|failure)\b\s*[:：]/i,
  /^\s*(error|failed|failure)\b/i,
  /检索失败|查询失败|工具失败|执行失败/,
];

function resultText(result: unknown): string {
  if (result === undefined || result === null) return "";
  if (typeof result === "string") return result;
  try {
    return JSON.stringify(result);
  } catch {
    return String(result);
  }
}

function matches(patterns: readonly RegExp[], text: string): boolean {
  return text.length > 0 && patterns.some((pattern) => pattern.test(text));
}

interface ListInfo {
  found: boolean;
  count: number | null;
}

const LIST_KEYS = ["results", "items", "matches", "papers", "documents", "snippets", "hits"] as const;

/**
 * Look for a result list without assuming one schema. Only an explicit array
 * (or a numeric count next to it) is treated as evidence of how many rows came
 * back; everything else stays unknown.
 */
function listInfo(result: unknown): ListInfo {
  let value = result;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return { found: false, count: null };
    }
    try {
      value = JSON.parse(trimmed);
    } catch {
      return { found: false, count: null };
    }
  }
  if (Array.isArray(value)) {
    return { found: true, count: value.length };
  }
  if (!value || typeof value !== "object") {
    return { found: false, count: null };
  }
  const record = value as Record<string, unknown>;
  for (const key of LIST_KEYS) {
    const nested = record[key];
    if (Array.isArray(nested)) {
      return { found: true, count: nested.length };
    }
  }
  // Some tools wrap the list in an object (e.g. `{ data: { results: [] } }`).
  for (const key of ["data", "payload", "result"] as const) {
    const nested = record[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const inner = nested as Record<string, unknown>;
      for (const listKey of LIST_KEYS) {
        const list = inner[listKey];
        if (Array.isArray(list)) {
          return { found: true, count: list.length };
        }
      }
    }
  }
  for (const key of ["count", "total", "num_results", "result_count"] as const) {
    const count = record[key];
    if (typeof count === "number" && Number.isFinite(count)) {
      return { found: true, count };
    }
  }
  return { found: false, count: null };
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

/** Structured readiness flags, when the tool reports them explicitly. */
function structuredNotReady(result: unknown): boolean {
  const value = parseJson(result);
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  for (const key of ["kb_ready", "knowledge_base_ready", "ready", "indexed", "built"] as const) {
    if (record[key] === false) return true;
  }
  return false;
}

function classify(step: ChatMessage): LocalRetrievalState {
  const text = resultText(step.toolResult);
  const hasResult = step.toolResult !== undefined && step.toolResult !== null;

  // The library state is the most useful fact, even if the tool surfaced it
  // through an error status.
  if (matches(NOT_READY_PATTERNS, text)) return "not-ready";
  if (structuredNotReady(step.toolResult)) return "not-ready";
  if (step.toolStatus === "failed" || step.toolStatus === "interrupted") return "failed";
  if (step.streaming && !hasResult) return "running";
  if (matches(FAILURE_PATTERNS, text)) return "failed";

  const list = listInfo(step.toolResult);
  if (list.found) return list.count === 0 ? "no-match" : "completed";

  if (!hasResult || text.trim() === "") {
    // Not streaming and no payload: report the missing record rather than
    // claiming a search is still running.
    return "empty";
  }
  if (matches(NO_MATCH_PATTERNS, text)) return "no-match";
  return "completed";
}

function library(tool: LocalRetrievalTool, locale: Locale): string {
  const papers = tool === "search_papers_local";
  if (locale === "zh-CN") return papers ? "本地文献库" : "本地知识库";
  return papers ? "local paper library" : "local knowledge base";
}

function describe(tool: LocalRetrievalTool, state: LocalRetrievalState, locale: Locale): LocalRetrievalOutcome {
  const zh = locale === "zh-CN";
  const lib = library(tool, locale);

  switch (state) {
    case "running":
      return {
        tool,
        state,
        short: zh ? `正在检索${tool === "search_papers_local" ? "本地文献" : "本地知识库"}` : `Searching the ${lib}`,
        impact: zh
          ? `正在查${lib}，返回后会更新这一行。`
          : `Searching the ${lib}; this line updates when results arrive.`,
        next: null,
      };
    case "not-ready":
      return {
        tool,
        state,
        short: zh
          ? `${lib}未就绪`
          : (tool === "search_papers_local" ? "Local paper library not ready" : "Local knowledge base not ready"),
        impact: tool === "search_papers_local"
          ? (zh
            ? "本地文献库尚未就绪，未查到本地来源。可在 设置 › 知识库 中建立。"
            : "The local paper library is not ready, so no local sources were searched. You can build one in Settings › Knowledge.")
          : (zh
            ? "本地知识库尚未就绪，未查到本地资料。可在 设置 › 知识库 中建立。"
            : "The local knowledge base is not ready, so nothing local was searched. You can build one in Settings › Knowledge."),
        next: zh
          ? "知识库还没建好。打开 设置 → 知识库 建一个，然后再试。"
          : "The knowledge base isn't built yet. Open Settings → Knowledge, create one, then try again.",
      };
    case "no-match":
      return {
        tool,
        state,
        short: zh ? `${lib}无匹配` : `No match in the ${lib}`,
        impact: zh
          ? `检索已完成，${lib}中没有匹配内容；这不代表别处没有相关资料。`
          : `The search finished with no matches in the ${lib}. This does not mean the material is unavailable elsewhere.`,
        next: zh ? "换用更宽泛的关键词后重试。" : "Try again with broader keywords.",
      };
    case "failed":
      return {
        tool,
        state,
        short: zh ? "检索未完成" : "Search did not finish",
        impact: zh
          ? `这次检索未完成，没有返回结果；原始记录已保留在下方技术详情中。`
          : `This search did not finish and returned no results. The raw record is kept under Technical details below.`,
        next: zh
          ? "可以重试；若持续失败，请查看技术详情。"
          : "You can retry; if it keeps failing, check the technical details.",
      };
    case "empty":
      return {
        tool,
        state,
        short: zh ? "无返回内容" : "No returned content",
        impact: zh
          ? "这次检索没有返回内容，暂时无法判断是否找到来源。"
          : "This search returned no content, so it is unclear whether anything was found.",
        next: zh ? "可以重试，或查看技术详情。" : "Retry, or check the technical details.",
      };
    case "recovered":
      return {
        tool,
        state,
        short: zh ? "检索已恢复" : "Search recovered",
        impact: zh
          ? "先前一次检索未完成，最近一次已返回结果。"
          : "An earlier search did not finish; the latest one returned results.",
        next: null,
      };
    case "completed":
    default:
      return {
        tool,
        state: "completed",
        short: zh ? "检索完成" : "Search complete",
        impact: zh
          ? `已从${lib}返回结果，来源见技术详情。`
          : `Results were returned from the ${lib}; sources are under Technical details.`,
        next: null,
      };
  }
}

/** Outcome of one tool call, or null when it is not a local retrieval call. */
export function localRetrievalOutcome(step: ChatMessage, locale: Locale): LocalRetrievalOutcome | null {
  if (step.kind !== "tool") return null;
  const name = step.toolName;
  if (!isLocalRetrievalTool(name)) return null;
  return describe(name, classify(step), locale);
}

/**
 * Outcome for a run of steps. A later completed call supersedes an earlier
 * failure of the same tool, so a recovered turn never keeps claiming an
 * ongoing failure.
 */
export function summarizeLocalRetrieval(
  steps: readonly ChatMessage[],
  locale: Locale,
): LocalRetrievalOutcome | null {
  const order: LocalRetrievalTool[] = [];
  const latest = new Map<LocalRetrievalTool, LocalRetrievalOutcome>();
  const failed = new Set<LocalRetrievalTool>();

  for (const step of steps) {
    const outcome = localRetrievalOutcome(step, locale);
    if (!outcome) continue;
    if (outcome.state === "failed" || outcome.state === "empty") {
      failed.add(outcome.tool);
    }
    let value = outcome;
    if (failed.has(outcome.tool) && (outcome.state === "completed" || outcome.state === "no-match")) {
      value = describe(outcome.tool, "recovered", locale);
      failed.delete(outcome.tool);
    }
    if (!latest.has(outcome.tool)) order.push(outcome.tool);
    latest.set(outcome.tool, value);
  }

  // A still-blocked library outranks a successful one, so an obstacle in the
  // paper library is never masked by a completed knowledge query.
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const outcome = latest.get(order[index]);
    if (outcome && ["not-ready", "no-match", "failed", "empty"].includes(outcome.state)) {
      return outcome;
    }
  }
  const last = order.length ? latest.get(order[order.length - 1]) : undefined;
  return last ?? null;
}

/** Short obstacle label for a collapsed row, or null when nothing is blocked. */
export function localObstacleHint(steps: readonly ChatMessage[], locale: Locale): string | null {
  const outcome = summarizeLocalRetrieval(steps, locale);
  if (!outcome) return null;
  if (outcome.state === "not-ready" || outcome.state === "no-match" || outcome.state === "failed" || outcome.state === "empty") {
    return outcome.short;
  }
  return null;
}
