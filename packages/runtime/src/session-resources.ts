/**
 * Per-conversation resource scoping.
 *
 * The wire contract is `SessionResources` in `@brainpilot/protocol`. The
 * runtime turns it into three concrete restrictions when an agent is created:
 *
 *  - skills: only the selected skill directories are mounted into Pi's skill
 *    pipeline, and `skill_search` only sees the selected router entries;
 *  - knowledge base: the single local KB can be switched off by omitting
 *    `local` (there is no multi-KB store yet, so no other id is meaningful);
 *  - external tools: only MCP servers named in `toolIds` contribute tools.
 *
 * Built-in tool switches (`builtinToolIds`) can only narrow the global
 * `tool_toggles.json` state; they never turn a globally disabled tool back on.
 */
import { access } from "node:fs/promises";
import { constants as FS } from "node:fs";
import { join } from "node:path";
import {
  SessionResourcesSchema,
  type SessionResources,
} from "@brainpilot/protocol";
import { isToolEnabled, TOGGLEABLE_TOOL_NAMES, type ToolToggles } from "./tool-toggles.js";

/** The only knowledge base the runtime can currently retrieve from. */
export const LOCAL_KNOWLEDGE_BASE_ID = "local";

const SKILL_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Parse a value from HTTP or persisted metadata. Throws on invalid input. */
export function resolveSessionResources(value: unknown): SessionResources | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = SessionResourcesSchema.safeParse(value);
  if (!parsed.success) throw new Error("invalid session resources");
  return parsed.data;
}

/** Persisted metadata must never make a session un-restorable. */
export function readStoredSessionResources(value: unknown): SessionResources | undefined {
  try {
    return resolveSessionResources(value);
  } catch {
    return undefined;
  }
}

/** Canonical form for equality checks and stable persistence. */
export function canonicalSessionResources(resources: SessionResources | undefined): string {
  if (!resources) return "";
  const sorted = (values: string[] | undefined) => values ? [...new Set(values)].sort() : undefined;
  return JSON.stringify({
    ...(resources.skillIds !== undefined ? { skillIds: sorted(resources.skillIds) } : {}),
    ...(resources.knowledgeBaseIds !== undefined
      ? { knowledgeBaseIds: sorted(resources.knowledgeBaseIds) }
      : {}),
    ...(resources.datasetIds !== undefined ? { datasetIds: sorted(resources.datasetIds) } : {}),
    ...(resources.toolIds !== undefined ? { toolIds: sorted(resources.toolIds) } : {}),
    ...(resources.builtinToolIds !== undefined
      ? { builtinToolIds: sorted(resources.builtinToolIds) }
      : {}),
  });
}

export function sameSessionResources(
  a: SessionResources | undefined,
  b: SessionResources | undefined,
): boolean {
  return canonicalSessionResources(a) === canonicalSessionResources(b);
}

/**
 * Apply session-level narrowing on top of the global tool toggles. Global
 * `false` always wins; when `builtinToolIds` is absent the global state is
 * inherited unchanged.
 */
export function toolTogglesForSession(
  global: ToolToggles | null,
  resources: SessionResources | undefined,
): ToolToggles | null {
  let out: ToolToggles | null = global ? { ...global } : null;
  const ensure = (): ToolToggles => {
    if (!out) out = {};
    return out;
  };

  if (resources?.builtinToolIds !== undefined) {
    const allowed = new Set(resources.builtinToolIds);
    for (const name of TOGGLEABLE_TOOL_NAMES) {
      if (!isToolEnabled(global, name)) {
        ensure()[name] = false;
      } else {
        ensure()[name] = allowed.has(name);
      }
    }
  }

  if (resources?.knowledgeBaseIds !== undefined
    && !resources.knowledgeBaseIds.includes(LOCAL_KNOWLEDGE_BASE_ID)) {
    ensure().get_domain_knowledge_local = false;
    ensure().search_papers_local = false;
  }

  return out;
}

/** Only MCP servers named by this conversation may contribute tools. */
export function filterMcpToolsForSession<T extends { name: string }>(
  tools: readonly T[],
  resources: SessionResources | undefined,
): T[] {
  if (resources?.toolIds === undefined) return [...tools];
  const allowed = new Set(resources.toolIds);
  return tools.filter((tool) => {
    if (!tool.name.startsWith("mcp__")) return true;
    const server = tool.name.slice("mcp__".length).split("__")[0] ?? "";
    return allowed.has(server);
  });
}

/** Is a router-relative skill path (`category/name` or a file under it) allowed? */
export function isRouterSkillAllowed(
  relativePath: string,
  allowed: ReadonlySet<string> | undefined,
): boolean {
  if (!allowed) return true;
  const normalized = relativePath.split(/[\\/]/).filter(Boolean).join("/");
  if (!normalized) return false;
  for (const id of allowed) {
    if (normalized === id || normalized.startsWith(`${id}/`)) return true;
  }
  return false;
}

export interface SessionSkillScope {
  /** Absolute always-on skill directories selected for this conversation. */
  paths: string[];
  /** Router-relative ids (`category/name`) selected for this conversation. */
  routerIds: Set<string>;
}

/**
 * Resolve selected `category/name` ids against the two on-disk libraries.
 * Unknown ids are ignored, so a deleted skill simply disappears instead of
 * breaking the session. Unsafe ids are ignored before touching the filesystem.
 */
export async function resolveSessionSkillScope(
  skillsDir: string,
  routerDir: string,
  ids: readonly string[],
): Promise<SessionSkillScope> {
  const paths: string[] = [];
  const routerIds = new Set<string>();
  for (const raw of ids) {
    const parts = raw.split("/");
    if (parts.length !== 2 || !parts.every((part) => SKILL_SEGMENT.test(part))) continue;
    const id = `${parts[0]}/${parts[1]}`;
    const candidates = [
      { dir: join(skillsDir, parts[0]!, parts[1]!), router: false },
      { dir: join(routerDir, parts[0]!, parts[1]!), router: true },
    ];
    let found = false;
    for (const candidate of candidates) {
      try {
        await access(join(candidate.dir, "SKILL.md"), FS.R_OK);
      } catch {
        continue;
      }
      if (candidate.router) routerIds.add(id);
      else paths.push(candidate.dir);
      found = true;
      break;
    }
    // An id that exists in neither library is stale metadata, not an error.
    void found;
  }
  return { paths, routerIds };
}
