import { workspaceAgentName } from "../chat/agentName";
import { formatToolName } from "../../utils/toolDisplay";
import { TraceNode } from "../../contracts/backend";

/**
 * Pure layout & formatting helpers for the reasoning-trace graph. Shared by the
 * live TracePanel, the presentational TraceGraphView / TraceNodeDetail, and the
 * demo player. No React, no side effects.
 */

export function formatTime(value?: string): string {
  if (!value) {
    return "-";
  }
  return new Date(value).toLocaleString();
}
export function getStatusLabelKey(status: string): string | null {
  if (status === "done" || status === "completed") {
    return "trace.status.done";
  }
  if (status === "running" || status === "in_progress") {
    return "trace.status.running";
  }
  if (status === "partial") return "trace.status.partial";
  if (status === "failed" || status === "error") return "trace.status.failed";
  if (status === "cancelled" || status === "interrupted") return "trace.status.cancelled";
  if (status === "pending" || status === "queued") return "trace.status.pending";
  return null;
}

export function normalizeStatus(status: string): string {
  if (status === "completed") return "done";
  if (status === "in_progress") return "running";
  return status;
}

export function getNodeKind(node: TraceNode): string {
  return node.nodeType || node.type || "step";
}

export function getNodeKindLabelKey(kind: string): string | null {
  switch (kind) {
    case "task":
      return "trace.kind.task";
    case "trace":
      return "trace.kind.trace";
    case "action":
      return "trace.kind.action";
    case "observation":
      return "trace.kind.observation";
    case "decision":
      return "trace.kind.decision";
    case "milestone":
      return "trace.kind.milestone";
    case "validation":
      return "trace.kind.validation";
    case "audit":
      return "trace.kind.audit";
    case "writing":
      return "trace.kind.writing";
    case "research":
      return "trace.kind.research";
    case "step":
      return "trace.kind.step";
    case "session_start":
      return "trace.kind.sessionStart";
    case "tool":
      return "trace.kind.tool";
    case "delegation":
      return "trace.kind.delegation";
    case "subagent":
      return "trace.kind.subagent";
    default:
      return null;
  }
}

export function truncateNodeTitle(title?: string, maxUnits = 26): string {
  if (!title) {
    return "";
  }
  let units = 0;
  let index = 0;
  for (const char of title) {
    units += char.charCodeAt(0) > 127 ? 2 : 1;
    if (units > maxUnits) {
      return title.slice(0, index) + "…";
    }
    index++;
  }
  return title;
}

export function formatDuration(ms?: number): string {
  if (ms === undefined) {
    return "-";
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  return `${(ms / 60_000).toFixed(1)}m`;
}

export const relationLabels: Record<string, string> = {
  necessitated_by: "needed by",
  used: "used",
  produced: "produced",
  comparison_with: "compared with",
  follows: "then",
  depends_on: "depends on",
  parent: "parent",
};

export const artifactLabels: Record<string, string> = {
  file: "file",
  data: "data",
  code: "code",
  text: "text",
  image: "image",
  figure: "figure",
  result: "result",
  doc: "doc",
  config: "config",
  dir: "dir",
  model: "model",
  log: "log",
  report: "report",
  paper: "paper",
};

export type TraceLayoutDirection = "LR" | "TB";

export type PositionedTraceNode = { node: TraceNode; x: number; y: number };

export interface TraceLayout {
  positioned: PositionedTraceNode[];
  byId: Map<string, PositionedTraceNode>;
  nodeWidth: number;
  nodeHeight: number;
  width: number;
  height: number;
}

export function buildTraceLayout(nodes: TraceNode[], direction: TraceLayoutDirection, compact = false): TraceLayout {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const levelCache = new Map<string, number>();
  const inProgress = new Set<string>();
  const layoutParents = (node: TraceNode): string[] => node.parents.map((parent) => parent.id);
  const getLevel = (node: TraceNode): number => {
    if (levelCache.has(node.id)) {
      return levelCache.get(node.id) as number;
    }
    // The Host guarantees one DAG across every parent conclusion. Keep this
    // guard for malformed legacy/external payloads so a bad graph degrades to
    // a root-level rank instead of crashing the entire Trace panel.
    if (inProgress.has(node.id)) return 0;
    inProgress.add(node.id);
    const parents = layoutParents(node);
    if (parents.length === 0) {
      inProgress.delete(node.id);
      levelCache.set(node.id, 0);
      return 0;
    }
    const level = 1 + Math.max(...parents.map((parentId) => {
      const parent = byId.get(parentId);
      return parent ? getLevel(parent) : 0;
    }));
    inProgress.delete(node.id);
    levelCache.set(node.id, level);
    return level;
  };
  const grouped = new Map<number, TraceNode[]>();
  for (const node of nodes) {
    const level = getLevel(node);
    grouped.set(level, [...(grouped.get(level) ?? []), node]);
  }
  const nodeWidth = compact ? 146 : direction === "LR" ? 200 : 214;
  const nodeHeight = compact ? 60 : 72;
  const levelGap = compact ? (direction === "LR" ? 178 : 100) : direction === "LR" ? 300 : 170;
  const siblingGap = compact ? (direction === "LR" ? 108 : 166) : direction === "LR" ? 140 : 260;
  // Center each level around a shared axis: the widest level defines the span,
  // and every other level is offset so its midpoint lines up with that axis.
  const maxSiblingCount = Math.max(1, ...Array.from(grouped.values()).map((s) => s.length));
  const baseOffset = compact ? (direction === "LR" ? 64 : 14) : direction === "LR" ? 62 : 80;
  const positioned = nodes.map((node) => {
    const level = getLevel(node);
    const siblings = grouped.get(level) ?? [];
    const index = siblings.findIndex((item) => item.id === node.id);
    const centeringShift = ((maxSiblingCount - siblings.length) * siblingGap) / 2;
    const crossPos = baseOffset + centeringShift + index * siblingGap;
    const x = direction === "LR" ? (compact ? 22 : 72) + level * levelGap : crossPos;
    const y = direction === "LR" ? crossPos : 62 + level * levelGap;
    return { node, x, y };
  });
  const maxX = Math.max(220, ...positioned.map((item) => item.x + nodeWidth));
  const maxY = Math.max(180, ...positioned.map((item) => item.y + nodeHeight));
  return {
    positioned,
    byId: new Map(positioned.map((item) => [item.node.id, item])),
    nodeWidth,
    nodeHeight,
    width: compact ? maxX + (direction === "LR" ? 22 : 14) : Math.max(720, maxX + 96),
    height: compact ? maxY + 62 : Math.max(360, maxY + 76),
  };
}

/**
 * Display-only vocabulary for tool-generated Trace node titles.
 *
 * Node titles are authored by the trace agent and sometimes arrive as the raw
 * tool id (`file_read`, `bash`) or as `tool + JSON arguments`. Those strings are
 * meaningful to developers but read like debug output to a researcher. Only the
 * presentation is translated here: node data, tool calls and trace events stay
 * untouched, and the raw title is still available as a hover tooltip.
 */
const TRACE_TOOL_LABEL_KEYS: Record<string, string> = {
  read: "trace.tool.read",
  file_read: "trace.tool.read",
  read_file: "trace.tool.read",
  bash: "trace.tool.bash",
  shell: "trace.tool.bash",
  run_command: "trace.tool.bash",
  write: "trace.tool.write",
  file_write: "trace.tool.write",
  write_file: "trace.tool.write",
  edit: "trace.tool.edit",
  file_edit: "trace.tool.edit",
  edit_file: "trace.tool.edit",
  grep: "trace.tool.grep",
  search: "trace.tool.grep",
  glob: "trace.tool.glob",
  find: "trace.tool.glob",
  ls: "trace.tool.ls",
  list: "trace.tool.ls",
  web_search: "trace.tool.webSearch",
  web_fetch: "trace.tool.webFetch",
  fetch: "trace.tool.webFetch",
};

export function deliveryToolLabelKey(name?: string): string | undefined {
  if (name === "save_delivery_scripts") return "trace.tool.saveAnalysisScripts";
  if (name === "run_delivery") return "trace.tool.generateDraft";
  return undefined;
}

function translateTool(raw: string, t: (key: string) => string): string | null {
  const key = deliveryToolLabelKey(raw) ?? TRACE_TOOL_LABEL_KEYS[raw.trim().toLowerCase()];
  return key ? t(key) : null;
}

/** Pull the one human-meaningful argument out of `{...}` / `key=value` noise. */
function readableDetail(raw: string): string {
  let detail = raw.trim().replace(/^[-–—:：·]\s*/, "");
  if (!detail) return "";
  if (detail.startsWith("{")) {
    try {
      const parsed = JSON.parse(detail) as Record<string, unknown>;
      for (const key of ["path", "file_path", "file", "command", "cmd", "query", "pattern", "url", "target", "name"]) {
        const value = parsed[key];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    } catch {
      // Not complete JSON (streaming/truncated): fall through to the raw text.
    }
  }
  const assignment = detail.match(/^(?:path|file|command|cmd|query|pattern|url|target|name)\s*=\s*(.+)$/i);
  if (assignment?.[1]) detail = assignment[1];
  return detail.replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
}

/** Translate a bare tool id, or `tool + arguments`, without touching the data. */
export function formatTraceNodeTitle(rawTitle: string, t: (key: string) => string): string {
  const title = (rawTitle ?? "").trim();
  if (!title) return "";
  const delegation = /^委派给 (librarian|experimentalist|engineer|writer|auditor)$/.exec(title);
  if (delegation) return `${t("trace.kind.delegation")} · ${workspaceAgentName(delegation[1], t)}`;
  if (title === "查询知识库") return t("trace.tool.lookup");
  const exact = translateTool(title, t);
  if (exact) return exact;
  if (title.startsWith("mcp__")) return formatToolName(title);

  const separated = title.match(/^([A-Za-z][\w-]*)\s*(?::|：|·|—|–|-|\s)\s*([\s\S]+)$/);
  if (separated) {
    const label = translateTool(separated[1], t);
    if (label) {
      const detail = readableDetail(separated[2]);
      return detail ? `${label} · ${detail}` : label;
    }
  }
  const parenthesized = title.match(/^([A-Za-z][\w-]*)\s*[（(]\s*([\s\S]*?)\s*[)）]\s*$/);
  if (parenthesized) {
    const label = translateTool(parenthesized[1], t);
    if (label) {
      const detail = readableDetail(parenthesized[2]);
      return detail ? `${label} · ${detail}` : label;
    }
  }
  return title;
}

/** Friendly chip label for `node.toolCalls`; raw ids live in 技术详情. */
export function formatTraceToolName(rawName: string, t: (key: string) => string): string {
  const known = translateTool(rawName, t);
  if (known) return known;
  if (rawName.startsWith("mcp__")) return formatToolName(rawName);
  return t("trace.tool.other");
}
