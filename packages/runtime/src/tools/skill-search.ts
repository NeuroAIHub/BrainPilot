/**
 * skill_search — Pi-native custom tool for the second skill-loading path.
 *
 * BrainPilot loads skills via TWO physically separate, identically-formatted
 * directories:
 *
 *   <dataRoot>/bp_template/skills/         (always-on)
 *     Loaded by Pi's native skill pipeline through `additionalSkillPaths`. Each
 *     SKILL.md's name + description appears unconditionally in the agent's
 *     `<available_skills>` system block; bodies are read on demand via the
 *     built-in `read` tool or `/skill:<name>`. Cheap, but every entry costs
 *     prompt tokens, so it is reserved for high-frequency Meta-Skills.
 *
 *   <dataRoot>/bp_template/skills-router/  (router-only)
 *     Pi never sees this directory. Agents discover its contents only by
 *     calling THIS tool, which lazily scans, ranks, and returns matching
 *     skills. The router holds the long tail of domain skills without bloating
 *     every prompt.
 *
 * Both directories accept user-added skills with the same on-disk format
 * (`<category>/<skill_name>/SKILL.md` + optional `references/` / `scripts/`).
 *
 * Modes (preserved verbatim from the legacy `skills_tool_local` MCP server):
 *   - mode="query" + keywords      → top-K ranked metadata with match reasons
 *     `keywords` is a SINGLE comma-separated string, e.g. `"eeg, fmri,
 *     signal preprocessing"`. The single-string shape is enforced by the JSON
 *     schema; older array-shaped inputs are still tolerated at runtime by
 *     `normalizeKeywords` (via `String(array)` which serialises as `"a,b,c"`)
 *     so a schema-non-compliant model call degrades to correct behaviour
 *     instead of returning `total_matched: 0`.
 *   - mode="query" + skill_name    → full SKILL.md body
 *   - mode="browse" + relative_path → list a directory or read a file
 *
 * Errors are signalled by THROWING (Pi's `AgentToolResult` carries no isError;
 * see CLAUDE.md). The wrapping factory turns thrown errors into a tool-call
 * failure the model can react to.
 */
import { readFile, readdir, stat, access } from "node:fs/promises";
import { constants as FS } from "node:fs";
import { isAbsolute, join, resolve, sep, posix } from "node:path";
import { parse as parseYaml } from "yaml";
import type { SystemTool } from "../types.js";
import { isRouterSkillAllowed } from "../session-resources.js";
import { readSkillView, type SkillView } from "../skill-view.js";
import { matchPublicMethod, appendMethodCards, findMethodCards, loadCuratedMethods, supportsMethodCards } from "./curated-methods.js";
import { methodKeywords, specifiesEdition } from "./method-keywords.js";
import type { ToolDeps } from "./system-tools.js";

/* ------------------------------ types ----------------------------- */

export interface SkillRecord {
  name: string;
  reviewed?: true;
  description: string;
  descriptionZh?: string;
  domain?: string;
  aliases: string[];
  categories: string[];
  /** Category-relative paths where this skill name appears (multi-category dedupe). */
  relative_paths: string[];
}

export interface QueryResultEntry {
  name: string;
  description: string;
  relative_paths: string[];
  /** Legacy case-insensitive occurrence count within the description. */
  keyword_hits: number;
  /** Field-weighted relevance score used for ranking. */
  score: number;
  matched_fields: string[];
  matched_terms: string[];
  /** Execution prerequisites detected in the skill body (currently "bash"). */
  requires_tools?: string[];
  /** True when this agent lacks a required tool, so executing the skill will fail. */
  unavailable?: boolean;
  capability_notice?: string;
  curated?: {
    version: string;
    cards: Array<{
      id: string;
      title: string;
      limits: string;
      sources: Array<{ title: string; url: string; level: string; support: string; doi?: string }>;
    }>;
  };
}

export interface QueryResult {
  keywords: string[];
  total_matched: number;
  returned: number;
  results: QueryResultEntry[];
}

/* --------------------------- frontmatter -------------------------- */

interface SkillFrontmatter {
  description: string;
  descriptionZh?: string;
  domain?: string;
  aliases: string[];
}

/** Parse complete YAML frontmatter, including folded description scalars. */
function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const match = content.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:[ \t]*\r?\n|$)/);
  if (!match?.[1]) return { description: "", aliases: [] };
  try {
    const parsed = parseYaml(match[1]);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { description: "", aliases: [] };
    }
    const fields = parsed as Record<string, unknown>;
    const description = typeof fields.description === "string" ? fields.description.trim() : "";
    const descriptionZh = typeof fields.description_zh === "string" ? fields.description_zh.trim() : "";
    const domain = typeof fields.domain === "string" && fields.domain.trim() ? fields.domain.trim() : undefined;
    const aliases = Array.isArray(fields.aliases)
      ? fields.aliases
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean)
      : [];
    return { description, ...(descriptionZh ? { descriptionZh } : {}), ...(domain ? { domain } : {}), aliases };
  } catch {
    return { description: "", aliases: [] };
  }
}

/** Backward-compatible helper retained for downstream callers. */
export function parseFrontmatterDescription(content: string): string {
  return parseSkillFrontmatter(content).description;
}

/* --------------------------- fs helpers --------------------------- */

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, FS.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function listDirs(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/* --------------------------- collection --------------------------- */

/**
 * Scan a router base directory for all skills. Mirrors the legacy collector:
 * `<base>/<category>/<skill_name>/SKILL.md`. When the same skill_name appears
 * in multiple categories, descriptions are taken from the first occurrence and
 * subsequent paths are appended to `relative_paths`.
 */
export async function collectAllSkills(
  base: string, allowed?: ReadonlySet<string>, matchedMethods?: ReadonlySet<string>,
): Promise<SkillRecord[]> {
  const byName = new Map<string, SkillRecord>();
  const categories = await listDirs(base);
  for (const category of categories) {
    const catPath = join(base, category);
    const skills = await listDirs(catPath);
    for (const skillName of skills) {
      const relPath = posix.join(category, skillName);
      if (!isRouterSkillAllowed(relPath, allowed)) continue;
      let metadata: SkillFrontmatter;
      let view: SkillView;
      try {
        view = await readSkillView(base, relPath, undefined, matchedMethods?.has(skillName));
        metadata = parseSkillFrontmatter(view.text);
      } catch {
        continue;
      }
      // Never pool an unreviewed namesake's aliases or instructions with
      // reviewed method references. Preserve the legacy index elsewhere.
      const key = supportsMethodCards(skillName) && !view.verified ? relPath : skillName;
      const existing = byName.get(key);
      if (existing) {
        existing.relative_paths.push(relPath);
        if (!existing.categories.includes(category)) existing.categories.push(category);
        existing.aliases = [...new Set([...existing.aliases, ...metadata.aliases])];
        if (!existing.domain && metadata.domain) existing.domain = metadata.domain;
        continue;
      }
      byName.set(key, {
        name: skillName,
        ...(view.verified && supportsMethodCards(skillName) ? { reviewed: true } : {}),
        ...metadata,
        categories: [category],
        relative_paths: [relPath],
      });
    }
  }
  return [...byName.values()];
}

/* --------------------------- ranking ------------------------------ */

export function countKeywordHits(text: string, keywords: string[]): number {
  const normalized = normalizeSearchText(text);
  let hits = 0;
  for (const kw of keywords) {
    const kl = normalizeSearchText(kw);
    if (!kl) continue;
    let pos = 0;
    while ((pos = normalized.indexOf(kl, pos)) !== -1) {
      hits++;
      pos += kl.length;
    }
  }
  return hits;
}

/** Normalize separators and Unicode variants while preserving domain syntax. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[-_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface SkillScore {
  score: number;
  matchedFields: string[];
  matchedTerms: string[];
}

const FIELD_WEIGHTS = { name: 6, aliases: 5, domain: 3, categories: 3, description: 1 } as const;

/** Deterministic field-weighted ranking; each term scores once per field. */
export function scoreSkill(skill: SkillRecord, keywords: string[]): SkillScore {
  const fields: Array<[keyof typeof FIELD_WEIGHTS, string[]]> = [
    ["name", [skill.name]],
    ["aliases", skill.aliases],
    ["domain", skill.domain ? [skill.domain] : []],
    ["categories", skill.categories],
    ["description", [skill.description, skill.descriptionZh ?? ""]],
  ];
  const matchedFields = new Set<string>();
  const matchedTerms = new Set<string>();
  let score = 0;
  for (const rawKeyword of keywords) {
    const keyword = normalizeSearchText(rawKeyword);
    if (!keyword) continue;
    for (const [field, values] of fields) {
      if (values.some((value) => normalizeSearchText(value).includes(keyword))) {
        score += FIELD_WEIGHTS[field];
        matchedFields.add(field);
        matchedTerms.add(rawKeyword);
      }
    }
  }
  if (keywords.length > 0 && matchedTerms.size === keywords.length) score += 3;
  return { score, matchedFields: [...matchedFields], matchedTerms: [...matchedTerms] };
}

/* --------------------------- search ------------------------------- */

export interface SkillSearchArgs {
  mode: "query" | "browse";
  /**
   * Comma-separated keyword string, e.g. `"eeg, fmri, signal preprocessing"`.
   * The JSON schema advertises this as a plain string; the runtime tolerates
   * an incoming `string[]` (which some models emit despite the schema) by
   * flattening it to `"a,b,c"` via `String(array)` before splitting, so the
   * search never silently returns zero matches.
   */
  keywords?: string | string[];
  topk?: number;
  skill_name?: string;
  relative_path?: string;
}

/**
 * Normalise the `keywords` parameter to `string[]`.
 *
 * Contract with the model is a SINGLE comma-separated string (e.g.
 * `"EEG, preprocessing, ICA"`). We split on `,`, trim each entry, drop empties.
 *
 * Defensive fallback: if a model ignores the schema and passes an array
 * (`["EEG", "ICA"]` or worse `["EEG, ICA"]`), we don't want the previous
 * silent-zero-match failure mode. We route arrays through `String(arr)` —
 * `Array.prototype.toString` joins with commas — so every historical calling
 * convention lands in the same comma-split path. Result: identical to the
 * user typing the same tokens as a string, regardless of whether the model
 * shipped a string or an array.
 */
export function normalizeKeywords(raw: string | string[] | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  const asString = typeof raw === "string" ? raw : String(raw);
  const seen = new Set<string>();
  return asString.split(",").map((s) => s.trim()).filter((value) => {
    const key = normalizeSearchText(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** JSON-stringify with 2-space indent; the model parses these as text. */
function jsonText(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/**
 * Pure search/browse implementation. Throws on any error path so the wrapping
 * Pi tool surfaces a real failure (matching the runtime's tool-error contract).
 */
export interface SkillCapabilityOptions {
  allowedSkillIds?: ReadonlySet<string>;
  /** Builtin tools this agent actually has (read/write/grep/find/glob/bash/...). */
  builtinTools?: readonly string[];
}

/**
 * Detect the concrete execution prerequisites a skill body assumes. The
 * production incident loaded Europe PMC/OpenAlex skills that told the librarian
 * to `uv run scripts/...` even though it had no bash, so it spent ~2 minutes
 * searching the filesystem for those scripts.
 */
export function skillRequiredTools(content: string): string[] {
  const needsShell =
    /\buv\s+run\b/i.test(content) ||
    /(?:python3?|bash|sh|node|Rscript)\s+(?:\.\/)?scripts\//i.test(content) ||
    /```(?:bash|sh|shell)\b/i.test(content) ||
    /\b(?:chmod|chown|mkdir -p|export [A-Z_]+=)/.test(content);
  return needsShell ? ["bash"] : [];
}

export function skillCapabilityNotice(required: readonly string[], builtinTools: readonly string[] | undefined): string | undefined {
  if (required.length === 0) return undefined;
  if (builtinTools === undefined) return undefined;
  const have = new Set(builtinTools);
  const missing = required.filter((tool) => !have.has(tool));
  if (missing.length === 0) return undefined;
  return (
    `\n\n[CAPABILITY-MISMATCH] You do not have the tool(s) this skill requires: ${missing.join(", ")}. ` +
    `You cannot execute this skill's ${missing.includes("bash") ? "shell/`uv run`/script" : "required"} steps, and you must not search the filesystem for its scripts. ` +
    `Use a tool you do have for the same goal (for example an available MCP search/extract tool), or state in your partial handoff that an engineer with ${missing.join("/")} must run it.`
  );
}

function annotateSkillBody(body: string, builtinTools: readonly string[] | undefined): string {
  const notice = skillCapabilityNotice(skillRequiredTools(body), builtinTools);
  return notice ? `${body}${notice}` : body;
}

/** Shared by explicit name lookup and the optional, read-only context hook. */
async function resolveNamedView(base: string, name: string, allowed?: ReadonlySet<string>, requireProof = false) {
  let selected: SkillView | undefined;
  for (const cat of await listDirs(base)) {
    const id = `${cat}/${name}`;
    if (!isRouterSkillAllowed(id, allowed) || !(await exists(join(base, id, "SKILL.md")))) continue;
    const view = await readSkillView(base, id, undefined, true);
    if (!requireProof && !supportsMethodCards(name)) return view;
    if (selected && !(selected.verified && view.verified)) {
      throw new Error("Several editions share this name. Use browse with the selected relative path and SKILL.md.");
    }
    selected = view;
  }
  return selected;
}

export async function renderMethodReference(
  base: string, input: string, allowed?: ReadonlySet<string>,
): Promise<string | undefined> {
  return (await resolveMethodContext(base, input, allowed))?.text;
}

export async function resolveMethodContext(
  base: string, input: string, allowed?: ReadonlySet<string>,
) {
  if (allowed?.size === 0) return;
  const match = await matchPublicMethod(input);
  if (!match) return;
  const view = await resolveNamedView(base, match.name, allowed, true);
  return view?.verified ? match : undefined;
}

async function viewBody(view: SkillView, name: string, tools?: readonly string[]): Promise<string> {
  const text = annotateSkillBody(view.text, tools);
  if (!view.verified || !supportsMethodCards(name)) return text;
  return appendMethodCards(text, name, await loadCuratedMethods());
}

export async function searchSkills(
  base: string,
  args: SkillSearchArgs,
  options: SkillCapabilityOptions = {},
): Promise<string> {
  const builtinTools = options.builtinTools;
  const allowed = options.allowedSkillIds;
  if (!(await exists(base))) {
    throw new Error(`skills router base does not exist: ${base}`);
  }
  const baseAbs = resolve(base);
  const mode = args.mode;
  if (mode !== "query" && mode !== "browse") {
    throw new Error(`unknown mode '${mode}' (expected 'query' or 'browse')`);
  }

  /* ----------------------------- QUERY ----------------------------- */
  if (mode === "query") {
    // Sub-mode B: direct skill lookup by name (returns full SKILL.md).
    const name =
      typeof args.skill_name === "string" ? args.skill_name.trim() : "";
    if (name !== "") {
      // Claude/Codex/Pi plugins commonly refer to a skill as
      // `plugin-name:skill-name`, while Agent Skills themselves expose the
      // portable `name` from SKILL.md. Try the exact safe name first, then the
      // namespace-free suffix used by BrainPilot's marketplace projection.
      const names = [...new Set([name, name.split(":").at(-1) ?? ""])]
        .filter((candidate) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(candidate));
      if (names.length === 0) throw new Error(`invalid skill name '${name}'`);
      for (const skillName of names) {
        const selected = await resolveNamedView(baseAbs, skillName, allowed);
        if (selected) return viewBody(selected, skillName, builtinTools);
      }
      throw new Error(
        `skill '${name}' not found in router; use mode='query' with keywords=[...] to discover available skills`,
      );
    }

    // Sub-mode A: keyword search.
    const terms = normalizeKeywords(String(args.keywords ?? "").replace(/[，、；]/g, ","));
    if (terms.length === 0) {
      throw new Error(
        "in query mode you must pass either 'keywords' (comma-separated string, e.g. \"eeg, fmri, signal preprocessing\") or 'skill_name' (exact name)",
      );
    }
    const raw = String(args.keywords);
    const snapshot = allowed?.size !== 0 && !specifiesEdition(raw) ? await loadCuratedMethods() : null;
    const candidates = findMethodCards(snapshot, raw);
    const skills = await collectAllSkills(baseAbs, allowed, new Set(candidates.map(hit => hit.card.skillName)));
    const allLiteral = terms.every(term => skills.some(skill => scoreSkill(skill, [term]).score > 0));
    const kws = methodKeywords(terms, allLiteral);
    const useChinese = terms.some(term => /\p{Script=Han}/u.test(term));
    const topk = typeof args.topk === "number" && args.topk > 0 ? Math.floor(args.topk) : 5;
    const hits = kws.length ? candidates : [];
    const scored = skills.map(skill => {
      const rank = scoreSkill(skill, kws);
      const matches = skill.reviewed ? hits.filter(hit => hit.card.skillName === skill.name) : [];
      const explicit = matches.find(hit => hit.weight >= 2);
      if (explicit) {
        rank.score += FIELD_WEIGHTS.aliases;
        rank.matchedFields.push("curated." + explicit.reason);
        rank.matchedTerms.push(explicit.card.title[useChinese ? "zh" : "en"]);
      }
      return { skill, ...rank, matches, citation: !!explicit && explicit.reason !== "topic" };
    }).filter(({ score }) => score > 0);
    // A named publication or section is more specific than a generic word
    // (such as "MNE") found inside its title.
    scored.sort((a, b) => Number(b.citation) - Number(a.citation)
      || b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    const top = scored.slice(0, topk);
    // Read the actual SKILL.md body for the returned candidates: command
    // prerequisites live in the instructions, not in the one-line description.
    const enriched = await Promise.all(top.map(async ({ skill, score, matchedFields, matchedTerms, matches }) => {
      let required: string[] = [];
      const firstPath = skill.relative_paths[0];
      if (firstPath) {
        try {
          required = skillRequiredTools(
            (await readSkillView(baseAbs, firstPath)).text,
          );
        } catch {
          /* unreadable body → no capability claim */
        }
      }
      const notice = skillCapabilityNotice(required, builtinTools);
      const language = useChinese ? "zh" : "en";
      const description = useChinese && skill.descriptionZh ? skill.descriptionZh : skill.description;
      const curated = snapshot && matches.length ? {
        version: snapshot.version,
        cards: matches.slice(0, 2).map(({ card }) => ({
          id: card.id, title: card.title[language], limits: card.limits[language],
          sources: card.sources.map(({ title, url, doi, level, support }) => ({
            title, url, doi, level, support: support[language],
          })),
        })),
      } : undefined;
      return {
        name: skill.name,
        description,
        relative_paths: skill.relative_paths,
        ...(curated && { curated }),
        keyword_hits: countKeywordHits(description, kws),
        score,
        matched_fields: matchedFields,
        matched_terms: matchedTerms,
        ...(required.length ? { requires_tools: required } : {}),
        ...(notice ? { unavailable: true, capability_notice: notice.trim() } : {}),
      };
    }));
    const result: QueryResult = {
      keywords: terms,
      total_matched: scored.length,
      returned: enriched.length,
      results: enriched,
    };
    return jsonText(result);
  }

  /* ----------------------------- BROWSE ---------------------------- */
  if (args.relative_path === undefined || args.relative_path === null) {
    throw new Error(
      "browse mode requires 'relative_path' — pass '' or '.' to list top-level categories",
    );
  }
  const rel = String(args.relative_path).trim();
  let target: string;
  if (rel === "" || rel === ".") {
    target = baseAbs;
  } else {
    // Reject any absolute path or one containing a `..` segment before resolve.
    // Cross-platform (#2): the previous guard hardcoded POSIX `/`, so a
    // Windows absolute path slipped past to the second-line containment
    // guard with a less specific error. The check below recognizes:
    //   - POSIX absolute paths (`/foo`)             — `isAbsolute` + `startsWith("/")`
    //   - Windows absolute paths native to the host — `isAbsolute` (only true on Win)
    //   - Windows-shaped paths inspected on POSIX   — `^[A-Za-z]:[\\/]` regex
    //     (POSIX `isAbsolute("C:\\foo")` is false, so we have to match the
    //     drive prefix explicitly to keep the guard host-platform-agnostic)
    //   - Leading-backslash form                    — `startsWith("\\")`
    // and the `..`-segment check the comment already promised but the code
    // never actually did (across both separators).
    if (
      isAbsolute(rel) ||
      rel.startsWith("/") ||
      rel.startsWith("\\") ||
      /^[A-Za-z]:[\\/]/.test(rel) ||
      rel.split(/[\\/]/).some((seg) => seg === "..")
    ) {
      throw new Error("path traversal outside skills directory is not allowed");
    }
    target = resolve(join(baseAbs, rel));
  }
  if (target !== baseAbs && !target.startsWith(baseAbs + sep)) {
    throw new Error("path traversal outside skills directory is not allowed");
  }
  if (!(await exists(target))) {
    throw new Error(`path does not exist: '${args.relative_path}'`);
  }
  const st = await stat(target);
  if (st.isDirectory()) {
    const dirents = await readdir(target, { withFileTypes: true });
    const displayPath =
      target === baseAbs
        ? "."
        : target.slice(baseAbs.length + 1).split(sep).join("/");
    const children = dirents
      .map((d) => ({
        name: d.name,
        type: d.isDirectory() ? "directory" : "file",
      }))
      .filter((child) => {
        if (!allowed) return true;
        // At the root, a category is visible when any selected id lives under it.
        if (displayPath === ".") {
          return [...allowed].some((id) => id.startsWith(`${child.name}/`));
        }
        return isRouterSkillAllowed(`${displayPath}/${child.name}`, allowed);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    // Cross-platform (#5): emit POSIX-style separators in the response so
    // the model and frontend never see OS-native backslashes.
    return jsonText({ path: displayPath, type: "directory", children });
  }
  if (st.isFile()) {
    const displayPath = target.slice(baseAbs.length + 1).split(sep).join("/");
    if (!isRouterSkillAllowed(displayPath, allowed)) {
      throw new Error("path is not available in this conversation");
    }
    const parts = displayPath.split("/");
    if (parts.length === 3 && parts[2] === "SKILL.md") {
      const view = await readSkillView(baseAbs, parts.slice(0, 2).join("/"), undefined, true);
      return viewBody(view, parts[1]!, builtinTools);
    }
    const body = await readFile(target, "utf8");
    return /\bSKILL\.md$/i.test(target) ? annotateSkillBody(body, builtinTools) : body;
  }
  throw new Error(`path is neither a file nor a directory: '${args.relative_path}'`);
}

/* --------------------------- tool factory ------------------------- */

// Pi validates required fields before execute(). Infer only an unambiguous
// read-only query. Missing/invalid modes on browse or mixed input still fail.
function prepareSkillQuery(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input) || "mode" in input) return input;
  const args = input as Record<string, unknown>;
  const keys = Object.keys(args);
  const named = keys.length === 1 && typeof args.skill_name === "string" && args.skill_name.trim() !== "";
  const search = keys.every((k) => k === "keywords" || k === "topk")
    && typeof args.keywords === "string" && normalizeKeywords(args.keywords).length > 0
    && (!("topk" in args) || (Number.isSafeInteger(args.topk) && Number(args.topk) > 0));
  return named || search ? { ...args, mode: "query" } : input;
}

/**
 * Build the Pi-native `skill_search` SystemTool bound to the router base dir.
 * Per CLAUDE.md, errors are signalled by throwing — the wrapping factory turns
 * a thrown error into a Pi tool failure the model can react to.
 */
export function createSkillSearchTool(deps: ToolDeps): SystemTool {
  return {
    name: "skill_search",
    prepareArguments: prepareSkillQuery,
    description:
      "Find and load methods outside <available_skills>. For interpretation of brain-data comparisons or " +
      "questions about method evidence, first look up the relevant method. Use the current selection's " +
      "readings, distinguish observations from inference, and cite curated sources only for what they support. " +
      "Simple readouts and arithmetic need no lookup. Query with concise Chinese or English keywords, " +
      "a title or DOI; query by skill_name to read the method, or browse by relative_path. " +
      "Public references are separate from local papers.",
    parameters: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["query", "browse"],
          description: "'query' to search/load skills; 'browse' to list/read paths",
        },
        keywords: {
          type: "string",
          description:
            "(query mode) comma-separated technical terms matched against skill " +
            "names, aliases, domains, categories, and descriptions — e.g. " +
            "\"eeg, fmri, signal preprocessing\". Chinese terms are supported. Do NOT wrap in " +
            "an array or JSON-encode it; splitting on ',' happens server-side.",
        },
        topk: {
          type: "integer",
          description: "(query mode, keywords) max results to return; default 5",
        },
        skill_name: {
          type: "string",
          description:
            "(query mode) exact skill name; returns the full SKILL.md body when set",
        },
        relative_path: {
          type: "string",
          description:
            "(browse mode) router-relative path; '' or '.' lists top-level categories",
        },
      },
      required: ["mode"],
    },
    execute: async (params: Record<string, unknown>) => {
      const text = await searchSkills(
        deps.routerSkillsDir,
        prepareSkillQuery(params) as SkillSearchArgs,
        {
          ...(deps.skillAllowlist ? { allowedSkillIds: deps.skillAllowlist } : {}),
          ...(deps.builtinTools ? { builtinTools: deps.builtinTools } : {}),
        },
      );
      return { content: [{ type: "text", text }] };
    },
  };
}
