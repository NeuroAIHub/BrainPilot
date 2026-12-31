import {
  BookOpen,
  FileText,
  GitBranch,
  Globe2,
  Route,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * One icon per tool family, shared by the chat activity rows and the Process
 * graph. Keep this mapping presentation-only: no runtime names or schemas here.
 */
export type ToolIconCategory =
  | "search"
  | "file"
  | "command"
  | "delegation"
  | "knowledge"
  | "external"
  | "other";

const ICONS: Record<ToolIconCategory, LucideIcon> = {
  search: Search,
  file: FileText,
  command: Terminal,
  delegation: GitBranch,
  knowledge: BookOpen,
  external: Globe2,
  other: Wrench,
};

const SEARCH_TOOLS = new Set(["search_web", "web_search", "tavily_search", "grep"]);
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
const COMMAND_TOOLS = new Set(["bash", "shell", "exec", "terminal", "run_in_background"]);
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
const KNOWLEDGE_TOOLS = new Set([
  "skill_search",
  "get_domain_knowledge_local",
  "search_papers_local",
]);

export function getToolCategory(toolName: string | undefined | null): ToolIconCategory {
  const name = (toolName ?? "").toLowerCase();
  if (!name) return "other";
  if (name.startsWith("mcp__") || name.startsWith("tavily_")) return "external";
  if (toolName === "save_delivery_scripts" || toolName === "run_delivery") return "file";
  if (DELEGATION_TOOLS.has(name) || name.includes("dispatch") || name.includes("subagent")) {
    return "delegation";
  }
  if (KNOWLEDGE_TOOLS.has(name) || name.includes("knowledge")) return "knowledge";
  if (COMMAND_TOOLS.has(name)) return "command";
  if (SEARCH_TOOLS.has(name)) return "search";
  if (FILE_TOOLS.has(name)) return "file";
  return "other";
}

export function getToolIcon(toolName: string | undefined | null): LucideIcon {
  return ICONS[getToolCategory(toolName)];
}

export interface ActivityStepLike {
  kind?: string;
  toolName?: string;
}

/** The folded activity line shows the latest tool family, or Sparkles for reasoning. */
export function getActivityIcon(steps: ReadonlyArray<ActivityStepLike>): LucideIcon {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step?.kind === "tool" && step.toolName) return getToolIcon(step.toolName);
  }
  return steps.some((step) => step.kind === "thinking") ? Sparkles : Wrench;
}

export interface TraceIconNode {
  type?: string;
  nodeType?: string;
  toolCalls?: string[];
  metadata?: Record<string, unknown>;
}

function metadataToolName(metadata: Record<string, unknown> | undefined, toolCalls: string[] | undefined): string | undefined {
  const raw = metadata?.toolNames;
  if (Array.isArray(raw)) {
    const first = raw.find((item): item is string => typeof item === "string" && item.length > 0);
    if (first) return first;
  }
  return toolCalls?.find((item) => item.length > 0);
}

export function getTraceNodeIcon(node: TraceIconNode): LucideIcon {
  const kind = node.nodeType || node.type || "step";
  if (kind === "session_start") return Route;
  if (kind === "tool") {
    const metadataCategory = node.metadata?.category;
    if (typeof metadataCategory === "string" && metadataCategory in ICONS) {
      return ICONS[metadataCategory as ToolIconCategory];
    }
    return getToolIcon(metadataToolName(node.metadata, node.toolCalls));
  }
  if (kind === "delegation" || kind === "subagent") return ICONS.delegation;
  if (kind === "artifact") return ICONS.file;
  if (kind === "audit" || kind === "validation") return ShieldCheck;
  if (kind === "decision" || kind === "milestone") return Sparkles;
  return Wrench;
}
