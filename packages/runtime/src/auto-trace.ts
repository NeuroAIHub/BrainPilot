/**
 * Automatic Graph-of-Trace capture for operational steps.
 *
 * The model remains free to call `record_trace` for semantic research nodes.
 * This recorder covers the deterministic runtime facts the Process view needs
 * even when the model never records anything:
 *
 *  - one delegation node per task (created/replied/cancelled);
 *  - one subagent node per spawned child run;
 *  - one tool node per agent run + tool category, with every call's args and
 *    raw result kept in `metadata.toolCalls` (technical details);
 *  - successful write/edit/bash outputs registered as node artifacts.
 *
 * Aggregation is deliberate: a long ReAct run with thirty search calls still
 * produces one "Search" node, not thirty nodes. Nodes are chained inside a run
 * (and child work hangs under its delegation) so the graph stays readable.
 */
import { CUSTOM_EVENT, type AgUiEvent, type SubagentStatus, type TaskRecord } from "@brainpilot/protocol";
import type { EventBus } from "./event-bus.js";
import type { GraphOfTrace } from "./trace.js";

const MAX_DETAIL_CHARS = 8_000;
const MAX_SUMMARY_CHARS = 120;

const TRACE_INTERNAL_TOOLS = new Set([
  "record_trace",
  "create_trace_node",
  "update_trace_node",
  "get_trace_graph",
  "get_trace_node",
  "get_trace_neighborhood",
  "get_trace_diff",
  "submit_result",
]);

const DELEGATION_TOOLS = new Set([
  "dispatch_task",
  "complete_task",
  "cancel_task",
  "spawn_subagent",
  "wait_subagent",
  "get_subagent",
  "cancel_subagent",
  "list_subagent_profiles",
]);

const SHELL_TOOLS = new Set(["bash", "shell", "exec", "terminal", "run_in_background"]);
const SEARCH_TOOLS = new Set([
  "search_web",
  "web_search",
  "tavily_search",
  "grep",
]);
const FILE_TOOLS = new Set([
  "read",
  "read_file",
  "write",
  "write_file",
  "edit",
  "apply_patch",
  "find",
  "glob",
  "ls",
  "list",
]);
const KNOWLEDGE_TOOLS = new Set([
  "skill_search",
  "get_domain_knowledge_local",
  "search_papers_local",
]);

export type ToolCategory = "search" | "file" | "command" | "knowledge" | "external" | "other";

export interface TraceToolStart {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  startedAt: number;
  runId?: string;
}

export interface TraceToolEnd {
  toolCallId: string;
  toolName: string;
  result: unknown;
  isError: boolean;
  durationMs: number;
  runId?: string;
}

interface ToolCallDetail {
  id: string;
  name: string;
  args: unknown;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  result?: unknown;
  isError?: boolean;
}

interface ToolGroup {
  nodeId: string;
  category: ToolCategory;
  runKey: string;
  calls: ToolCallDetail[];
  toolNames: Set<string>;
  artifacts: Set<string>;
  pending: number;
  errorCount: number;
}

function oneLine(value: unknown, max = MAX_SUMMARY_CHARS): string {
  const text = typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);
  const normalized = text.replace(/\s+/gu, " ").trim();
  return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized;
}

function pathFrom(args: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function usablePath(raw: string): string | undefined {
  const value = raw.trim().replace(/^['"]|['"]$/g, "");
  if (!value || value.startsWith("-") || value.startsWith("~")) return undefined;
  if (value.startsWith("/") || value.startsWith("../") || value.includes("$") || value.includes("`")) return undefined;
  if (value === "/dev/null" || value.startsWith("/dev/") || value.startsWith("&")) return undefined;
  if (!/[./\\]/u.test(value) && !/\.[a-z0-9]{1,8}$/iu.test(value)) return undefined;
  return value.replace(/^\.\//u, "");
}

/**
 * Conservative artifact extraction. write/edit arguments carry the path; for
 * bash we only trust explicit output redirection or tee, never arbitrary text.
 */
export function extractToolArtifacts(toolName: string, args: Record<string, unknown>): string[] {
  const name = toolName.toLowerCase();
  const paths = new Set<string>();
  if (name === "write" || name === "write_file" || name === "edit" || name === "apply_patch") {
    const path = pathFrom(args, ["path", "file_path", "filePath"]);
    if (path) {
      const safe = usablePath(path);
      if (safe) paths.add(safe);
    }
  }
  if (name === "bash" || name === "shell" || name === "exec" || name === "terminal") {
    const command = typeof args.command === "string" ? args.command : "";
    const pattern = /(?:^|[;&|]\s*|\s)(?:>>?|tee(?:\s+-a)?\s+)\s*("[^"]+"|'[^']+'|[^\s;|&]+)/gu;
    for (const match of command.matchAll(pattern)) {
      const safe = usablePath(match[1] ?? "");
      if (safe) paths.add(safe);
    }
  }
  return [...paths];
}

/** Paths that complete_task / record_trace replies explicitly mention. */
export function extractMentionedPaths(text: string | undefined): string[] {
  if (!text) return [];
  const paths = new Set<string>();
  const pattern = /(?:^|[\s`"'(])((?:\.{0,2}\/)?[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+\.[A-Za-z0-9]{1,10})(?=$|[\s`"'),.:;])/gu;
  for (const match of text.matchAll(pattern)) {
    const safe = usablePath(match[1] ?? "");
    if (safe) paths.add(safe);
  }
  return [...paths];
}

export function toolCategory(toolName: string): ToolCategory {
  const name = toolName.toLowerCase();
  if (name.startsWith("mcp__") || name.startsWith("tavily_")) return "external";
  if (KNOWLEDGE_TOOLS.has(name) || name.includes("knowledge")) return "knowledge";
  if (SHELL_TOOLS.has(name)) return "command";
  if (SEARCH_TOOLS.has(name)) return "search";
  if (FILE_TOOLS.has(name)) return "file";
  return "other";
}

export function toolStepTitle(category: ToolCategory): string {
  switch (category) {
    case "search":
      return "搜索资料";
    case "file":
      return "处理文件";
    case "command":
      return "运行命令";
    case "knowledge":
      return "查询知识库";
    case "external":
      return "调用外部工具";
    default:
      return "调用工具";
  }
}

export function toolGoal(category: ToolCategory, toolName: string, args: Record<string, unknown>): string {
  if (category === "search") {
    const query = pathFrom(args, ["query", "q", "pattern", "search"]);
    return query ? `搜索「${oneLine(query, 60)}」` : "搜索资料";
  }
  if (category === "file") {
    const path = pathFrom(args, ["path", "file_path", "filePath"]);
    if (path) {
      const action = /^(write|write_file|edit|apply_patch)$/iu.test(toolName) ? "写入" : "读取";
      return `${action} ${oneLine(path, 80)}`;
    }
    return "处理文件";
  }
  if (category === "knowledge") {
    const query = pathFrom(args, ["query", "q", "text"]);
    return query ? `查询「${oneLine(query, 60)}」` : "查询知识库";
  }
  if (category === "external") return `调用 ${toolName}`;
  if (category === "command") return "运行命令";
  return `调用 ${toolName}`;
}

function detail(value: unknown): unknown {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") {
    return value.length > MAX_DETAIL_CHARS ? `${value.slice(0, MAX_DETAIL_CHARS)}\n… [truncated]` : value;
  }
  try {
    const text = JSON.stringify(value);
    if (text.length <= MAX_DETAIL_CHARS) return value;
    return `${text.slice(0, MAX_DETAIL_CHARS)}\n… [truncated]`;
  } catch {
    return String(value).slice(0, MAX_DETAIL_CHARS);
  }
}

function runKey(agent: string, runId: string | undefined): string {
  return `${agent}\u0000${runId ?? "run"}`;
}

function toolGroupKey(agent: string, runId: string | undefined, category: ToolCategory): string {
  return `${runKey(agent, runId)}\u0000${category}`;
}

function subagentStatus(status: SubagentStatus["status"]): string {
  if (status === "succeeded") return "completed";
  if (status === "cancelled") return "cancelled";
  if (status === "failed" || status === "blocked" || status === "timed_out" || status === "interrupted") {
    return "failed";
  }
  return "in_progress";
}

export class AutoTraceRecorder {
  private readonly pendingTools = new Map<string, {
    agent: string;
    runId?: string;
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    startedAt: number;
    category: ToolCategory;
  }>();
  private readonly groups = new Map<string, ToolGroup>();
  private readonly lastByRun = new Map<string, string>();
  private readonly lastByAgent = new Map<string, string>();
  private readonly delegations = new Map<string, string>();
  private readonly delegationByAgent = new Map<string, string>();
  private readonly subagents = new Map<string, string>();

  constructor(
    private readonly trace: GraphOfTrace,
    private readonly bus: EventBus,
  ) {
    this.bus.subscribe((event) => this.onBusEvent(event));
  }

  onToolStart(info: TraceToolStart & { agent: string }): void {
    if (this.ignored(info.agent, info.toolName)) return;
    const category = toolCategory(info.toolName);
    const key = toolGroupKey(info.agent, info.runId, category);
    this.pendingTools.set(info.toolCallId, { ...info, category });
    const call: ToolCallDetail = {
      id: info.toolCallId,
      name: info.toolName,
      args: detail(info.args),
      startedAt: new Date(info.startedAt).toISOString(),
    };
    const existing = this.groups.get(key);
    if (existing) {
      existing.pending++;
      existing.calls.push(call);
      existing.toolNames.add(info.toolName);
      return;
    }
    const parentId = this.lastByRun.get(runKey(info.agent, info.runId))
      ?? this.delegationByAgent.get(info.agent);
    const node = this.trace.createNode({
      title: toolStepTitle(category),
      type: "tool",
      status: "in_progress",
      agent: info.agent,
      description: toolGoal(category, info.toolName, info.args),
      ...(parentId
        ? { parents: [{ id: parentId, relation: "follows", explanation: "Host-captured chronological step." }] }
        : {}),
      toolCalls: [info.toolName],
      metadata: {
        auto: true,
        kind: "tool",
        category,
        callCount: 1,
        pendingCount: 1,
        errorCount: 0,
        toolCalls: [call],
      },
    });
    this.groups.set(key, {
      nodeId: node.id,
      category,
      runKey: runKey(info.agent, info.runId),
      calls: [call],
      toolNames: new Set([info.toolName]),
      artifacts: new Set(),
      pending: 1,
      errorCount: 0,
    });
    this.lastByRun.set(runKey(info.agent, info.runId), node.id);
    this.lastByAgent.set(info.agent, node.id);
  }

  onToolEnd(info: TraceToolEnd & { agent: string }): void {
    if (this.ignored(info.agent, info.toolName)) return;
    const pending = this.pendingTools.get(info.toolCallId);
    if (!pending) return;
    this.pendingTools.delete(info.toolCallId);
    const key = toolGroupKey(info.agent, pending.runId, pending.category);
    const group = this.groups.get(key);
    if (!group) return;

    const call = group.calls.find((item) => item.id === info.toolCallId);
    if (call) {
      call.endedAt = new Date(pending.startedAt + info.durationMs).toISOString();
      call.durationMs = Math.max(0, info.durationMs);
      call.result = detail(info.result);
      call.isError = info.isError;
    }
    group.pending = Math.max(0, group.pending - 1);
    if (info.isError) group.errorCount++;
    group.toolNames.add(info.toolName);

    const artifacts = info.isError ? [] : extractToolArtifacts(info.toolName, pending.args);
    const newArtifacts = artifacts.filter((path) => !group.artifacts.has(path));
    for (const path of newArtifacts) group.artifacts.add(path);

    const count = group.calls.length;
    const goal = toolGoal(pending.category, info.toolName, pending.args);
    const status = group.pending > 0
      ? "in_progress"
      : group.errorCount === count
        ? "failed"
        : "completed";
    this.trace.updateNode(group.nodeId, {
      status,
      description: count > 1 ? `${goal}（共 ${count} 次）` : goal,
      toolCalls: [...group.toolNames],
      ...(newArtifacts.length
        ? { artifacts: newArtifacts.map((path) => ({ path, type: "file" })) }
        : {}),
      metadata: {
        auto: true,
        kind: "tool",
        category: group.category,
        callCount: count,
        pendingCount: group.pending,
        errorCount: group.errorCount,
        toolCalls: group.calls,
      },
      ...(status === "failed" ? { errorMessage: "工具调用失败" } : {}),
    });
  }

  private onBusEvent(event: AgUiEvent): void {
    if (event.type !== "CUSTOM") return;
    if (event.name === CUSTOM_EVENT.TASK_STATE) {
      const value = event.value as { op?: string; task?: TaskRecord } | undefined;
      if (!value?.op || !value.task) return;
      if (value.op === "created") this.onTaskCreated(value.task);
      else if (value.op === "replied" || value.op === "cancelled" || value.op === "resumed" || value.op === "updated") {
        this.onTaskUpdated(value.task);
      }
      return;
    }
    if (event.name === CUSTOM_EVENT.SUBAGENT_STATE) {
      this.onSubagent(event.value as SubagentStatus);
    }
  }

  private onTaskCreated(task: TaskRecord): void {
    if (task.created_by === "trace" || task.assigned_to === "trace" || this.delegations.has(task.id)) return;
    const parentId = this.lastByAgent.get(task.created_by);
    const node = this.trace.createNode({
      title: `委派给 ${task.assigned_to}`,
      type: "delegation",
      status: "in_progress",
      agent: task.created_by,
      description: oneLine(task.content),
      ...(parentId
        ? { parents: [{ id: parentId, relation: "follows", explanation: "Task dispatched by this step." }] }
        : {}),
      toolCalls: ["dispatch_task"],
      metadata: {
        auto: true,
        kind: "delegation",
        taskId: task.id,
        from: task.created_by,
        to: task.assigned_to,
        taskStatus: task.status,
        task: task.content,
      },
    });
    this.delegations.set(task.id, node.id);
    this.delegationByAgent.set(task.assigned_to, node.id);
    this.lastByAgent.set(task.created_by, node.id);
  }

  private onTaskUpdated(task: TaskRecord): void {
    const nodeId = this.delegations.get(task.id);
    if (!nodeId) return;
    const status = task.status === "replied"
      ? (task.outcome === "partial" || task.partial ? "partial" : "completed")
      : task.status === "cancelled"
        ? "cancelled"
        : "in_progress";
    const artifacts = task.status === "replied" ? extractMentionedPaths(task.reply) : (task.artifacts ?? []);
    if (task.status !== "pending" && this.delegationByAgent.get(task.assigned_to) === nodeId) {
      this.delegationByAgent.delete(task.assigned_to);
    }
    const title = status === "partial"
      ? `委派给 ${task.assigned_to}（未完成）`
      : task.status === "pending" && (task.resume_count ?? 0) > 0
        ? `续做：${task.assigned_to}`
        : undefined;
    this.trace.updateNode(nodeId, {
      ...(title ? { title } : {}),
      status,
      ...(artifacts.length ? { artifacts: artifacts.map((path) => ({ path, type: "file" })) } : {}),
      metadata: {
        auto: true,
        kind: "delegation",
        taskId: task.id,
        from: task.created_by,
        to: task.assigned_to,
        taskStatus: task.status,
        task: task.content,
        ...(task.outcome ? { outcome: task.outcome } : {}),
        ...(task.partial ? { partial: true } : {}),
        ...(task.resume_count ? { resumeCount: task.resume_count } : {}),
        ...(task.steps_used !== undefined ? { stepsUsed: task.steps_used } : {}),
        ...(task.max_steps !== undefined ? { maxSteps: task.max_steps } : {}),
        ...(task.reply !== undefined ? { reply: detail(task.reply) } : {}),
      },
      ...(status === "cancelled" ? { errorMessage: oneLine(task.reply ?? "任务已取消") } : {}),
    });
  }

  private onSubagent(status: SubagentStatus): void {
    if (!status?.id || status.parentAgent === "trace") return;
    const nodeStatus = subagentStatus(status.status);
    const existing = this.subagents.get(status.id);
    const artifacts = status.artifacts ?? [];
    if (existing) {
      this.trace.updateNode(existing, {
        status: nodeStatus,
        ...(artifacts.length ? { artifacts: artifacts.map((path) => ({ path, type: "file" })) } : {}),
        metadata: {
          auto: true,
          kind: "subagent",
          subagentId: status.id,
          profile: status.profile,
          label: status.label,
          task: status.task,
          taskStatus: status.status,
          ...(status.resultSummary ? { resultSummary: detail(status.resultSummary) } : {}),
          ...(status.error ? { error: detail(status.error) } : {}),
        },
        ...(nodeStatus === "failed" ? { errorMessage: oneLine(status.error ?? "子智能体失败") } : {}),
      });
      return;
    }
    const parentId = this.delegationByAgent.get(status.parentAgent)
      ?? this.lastByAgent.get(status.parentAgent);
    const node = this.trace.createNode({
      title: `子智能体 ${status.label || status.profile}`,
      type: "subagent",
      status: nodeStatus,
      agent: status.parentAgent,
      description: oneLine(status.task),
      ...(parentId
        ? { parents: [{ id: parentId, relation: "follows", explanation: "Child run started from this step." }] }
        : {}),
      toolCalls: ["spawn_subagent"],
      ...(artifacts.length ? { artifactOutputs: artifacts.map((path) => ({ path, type: "file" })) } : {}),
      metadata: {
        auto: true,
        kind: "subagent",
        subagentId: status.id,
        profile: status.profile,
        label: status.label,
        task: status.task,
        taskStatus: status.status,
      },
    });
    this.subagents.set(status.id, node.id);
    this.lastByAgent.set(status.parentAgent, node.id);
  }

  private ignored(agent: string, toolName: string): boolean {
    if (agent === "trace") return true;
    const name = toolName.toLowerCase();
    return TRACE_INTERNAL_TOOLS.has(name) || DELEGATION_TOOLS.has(name);
  }
}
