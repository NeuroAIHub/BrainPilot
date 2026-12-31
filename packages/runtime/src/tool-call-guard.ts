/**
 * Task-session tool guard: no-progress protection for repeated/failing calls.
 *
 * Two independent rules, both task/session scoped:
 *  1. For replayable lookups, a second call with the same arguments is not
 *     executed again; the previous result is returned with an "already
 *     checked" notice. This is deliberately conservative: only read-only /
 *     external lookups are cached (mutations, coordination, and progress tools
 *     are never cached).
 *  2. An external (MCP) tool that fails twice in a row is short-circuited for
 *     the rest of the session: further calls return "tool unavailable, use a
 *     different method" without touching the network. A success resets the
 *     streak.
 *
 * The model-facing timeout copy also changed: it no longer says "try again
 * later", which the production incident followed seven times.
 */
import type { SystemTool, SystemToolResult } from "./types.js";

/** External tool failure streak that opens the circuit. */
export const CONSECUTIVE_FAILURE_LIMIT = 2;

export const DUPLICATE_CALL_NOTICE =
  "[已查过] 这次调用与上一次的工具和参数相同，已直接返回上次结果，没有再次执行。请改用不同来源/参数，或基于已有结果收尾。";

export const TOOL_CIRCUIT_OPEN_MESSAGE =
  "该工具当前不可用：本任务内已连续失败 2 次，运行时已短路，不再真正调用。请换别的来源或方法，或基于已有结果交回 partial。";

/** Tools whose result may be replayed without changing state. */
const CACHEABLE_TOOLS = new Set([
  "skill_search",
  "get_domain_knowledge_local",
  "search_papers_local",
]);

const VOLATILE_ARG_KEYS = new Set([
  "timestamp",
  "time",
  "now",
  "request_id",
  "requestId",
  "nonce",
  "trace_id",
  "traceId",
]);

export function isCacheableTool(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("mcp__") || CACHEABLE_TOOLS.has(lower);
}

/** Deterministic JSON with sorted keys, trimmed strings, volatile keys dropped. */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value.trim());
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => !VOLATILE_ARG_KEYS.has(key))
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

/** Tool name + equivalent normalized arguments. */
export function toolFingerprint(toolName: string, args: Record<string, unknown>): string {
  return `${toolName.toLowerCase()}\u0000${stableStringify(args)}`;
}

export interface ToolCallGuardOptions {
  /** Override for tests. */
  failureLimit?: number;
}

interface CachedCall {
  text: string;
  isError: boolean;
}

/**
 * Per-session guard. Wrap each cacheable SystemTool once and keep one instance
 * on the SessionEntry so the cache/circuit survive across runs.
 */
export class ToolCallGuard {
  private readonly cache = new Map<string, CachedCall>();
  private readonly failures = new Map<string, number>();
  private readonly openCircuits = new Set<string>();

  constructor(private readonly opts: ToolCallGuardOptions = {}) {}

  private failureKey(agent: string, toolName: string): string {
    // MCP server and tool ids are case-sensitive, including when two
    // different clients advertise tools with otherwise identical names.
    const key = toolName.startsWith("mcp__") ? toolName : toolName.toLowerCase();
    return `${agent}\u0000${key}`;
  }

  private cacheKey(agent: string, toolName: string, args: Record<string, unknown>): string {
    return `${this.failureKey(agent, toolName)}\u0000${stableStringify(args)}`;
  }

  isCircuitOpen(agent: string, toolName: string): boolean {
    return this.openCircuits.has(this.failureKey(agent, toolName));
  }

  /** Wrap a cacheable tool for one agent. Non-cacheable tools pass through. */
  wrap(tool: SystemTool, agent: string): SystemTool {
    if (!isCacheableTool(tool.name)) return tool;
    const guard = this;
    // The live skill scope, local files and public references can all change
    // within a session. Recheck them on each call, keeping failure tracking.
    const replay = tool.name === "skill_search" ? undefined : this.cache;
    return {
      ...tool,
      execute: async (params: Record<string, unknown>): Promise<SystemToolResult> => {
        const key = guard.cacheKey(agent, tool.name, params);
        if (guard.openCircuits.has(guard.failureKey(agent, tool.name))) {
          return { content: [{ type: "text", text: TOOL_CIRCUIT_OPEN_MESSAGE }], isError: true };
        }
        const cached = replay?.get(key);
        if (cached) {
          return {
            content: [{ type: "text", text: `${cached.text}\n\n${DUPLICATE_CALL_NOTICE}` }],
            ...(cached.isError ? { isError: true } : {}),
          };
        }
        const result = await tool.execute(params);
        const text = result.content.map((part) => part.text).join("");
        const isError = result.isError === true;
        replay?.set(key, { text, isError });
        if (isError) {
          const streak = (guard.failures.get(guard.failureKey(agent, tool.name)) ?? 0) + 1;
          guard.failures.set(guard.failureKey(agent, tool.name), streak);
          if (streak >= (guard.opts.failureLimit ?? CONSECUTIVE_FAILURE_LIMIT)) {
            guard.openCircuits.add(guard.failureKey(agent, tool.name));
          }
        } else {
          guard.failures.delete(guard.failureKey(agent, tool.name));
        }
        return result;
      },
    };
  }
}
