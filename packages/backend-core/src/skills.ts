/**
 * Read-only skill inventory for the in-conversation resource picker.
 *
 * The runtime owns skill loading; this endpoint only mirrors what is already on
 * disk under `<dataDir>/bp_template/`:
 *   - `skills/<category>/<name>/SKILL.md`        always-on library
 *   - `skills-router/<category>/<name>/SKILL.md` router library
 *
 * Marketplace installs project skills into `skills-router/99_Marketplace_*`,
 * so the category is enough to label a row "已安装" without a second registry
 * read. The id is the category/name pair the runtime uses to scope a session.
 */
import { createHash } from "node:crypto";
import { readSkillView } from "@brainpilot/runtime";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export type SkillCatalogSource = "builtin" | "installed";

export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  descriptionZh?: string;
  aliases?: string[];
  version?: string;
  definitionHash?: string;
  contentHash?: string;
  source: SkillCatalogSource;
  category: string;
  library: "skills" | "router";
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function frontmatterField(text: string, field: string): string | undefined {
  if (!text.startsWith("---")) return undefined;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return undefined;
  const header = text.slice(3, end);
  const lines = header.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const match = new RegExp(`^${field}\\s*:\\s*(.*)$`, "i").exec(lines[index]!);
    if (!match) continue;
    let value = match[1]!.trim();
    if (value === "|" || value === ">" || value === "|-" || value === ">-") {
      const collected: string[] = [];
      for (let next = index + 1; next < lines.length; next++) {
        const line = lines[next]!;
        if (line.trim() && !/^\s+/.test(line)) break;
        collected.push(line.trim());
      }
      value = collected.filter(Boolean).join(value.startsWith(">") ? " " : "\n");
    }
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\s+/g, " ").trim();
    return value || undefined;
  }
  return undefined;
}

// Only expose portable, single-line JSON alias lists to the picker.
// Other YAML formats continue to be handled by the runtime search tool.
function readAliases(text: string): string[] | undefined {
  const raw = frontmatterField(text, "aliases");
  if (!raw) return;
  try {
    const values: unknown = JSON.parse(raw);
    if (Array.isArray(values) && values.every(v => typeof v === "string")) {
      return values.map(v => v.trim()).filter(Boolean);
    }
  } catch { /* optional field */ }
}

async function listDirs(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

async function readLibrary(root: string, library: SkillCatalogEntry["library"]): Promise<SkillCatalogEntry[]> {
  const out: SkillCatalogEntry[] = [];
  for (const category of await listDirs(root)) {
    if (!SAFE_SEGMENT.test(category)) continue;
    for (const name of await listDirs(join(root, category))) {
      if (!SAFE_SEGMENT.test(name)) continue;
      const id = `${category}/${name}`;
      let text: string;
      let contentHash: string | undefined;
      try {
        if (library === "router") {
          ({ text, contentHash } = await readSkillView(root, id));
        } else {
          text = await readFile(join(root, category, name, "SKILL.md"), "utf8");
        }
      } catch {
        continue;
      }
      const version = frontmatterField(text, "version");
      const descriptionZh = frontmatterField(text, "description_zh");
      const aliases = readAliases(text);
      out.push({
        id,
        ...(version && /^\d+(?:\.\d+){0,2}$/.test(version) ? { version } : {}),
        ...(descriptionZh && { descriptionZh }),
        ...(aliases?.length && { aliases }),
        ...(contentHash && { contentHash }),
        ...(!category.startsWith("99_Marketplace_") &&
          { definitionHash: createHash("sha256").update(text).digest("hex") }),
        name: frontmatterField(text, "name") ?? name,
        description: frontmatterField(text, "description") ?? "没有说明。",
        source: category.startsWith("99_Marketplace_") ? "installed" : "builtin",
        category,
        library,
      });
    }
  }
  return out;
}

export async function listSkillCatalog(dataDir: string): Promise<SkillCatalogEntry[]> {
  const template = join(dataDir, "bp_template");
  const [alwaysOn, router] = await Promise.all([
    readLibrary(join(template, "skills"), "skills"),
    readLibrary(join(template, "skills-router"), "router"),
  ]);
  const byId = new Map<string, SkillCatalogEntry>();
  // Always-on wins on an id collision: that copy is the one Pi actually mounts
  // by default, so the picker should describe that copy.
  for (const entry of [...alwaysOn, ...router]) {
    if (!byId.has(entry.id)) byId.set(entry.id, entry);
  }
  const counts = new Map<string, number>();
  for (const entry of byId.values()) {
    if (entry.source === "builtin") counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
  }
  for (const entry of byId.values()) {
    if ((counts.get(entry.name) ?? 0) < 2) {
      delete entry.definitionHash;
      delete entry.contentHash;
    }
  }
  return [...byId.values()].sort((left, right) =>
    left.source !== right.source
      ? left.source === "builtin" ? -1 : 1
      : left.name.localeCompare(right.name),
  );
}
