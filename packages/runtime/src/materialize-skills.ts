/**
 * materialize-skills.ts — copy the bundled `@brainpilot/skills` content into a
 * data dir, splitting it across TWO physically separate skill libraries:
 *
 *   <dataRoot>/bp_template/skills/         (always-on, Pi-native)
 *     Loaded through Pi's `additionalSkillPaths`. Every SKILL.md's name +
 *     description appears in the agent's `<available_skills>` block. Reserved
 *     for high-frequency Meta-Skills so the prompt does not bloat.
 *
 *   <dataRoot>/bp_template/skills-router/  (router-only)
 *     Pi never sees this directory; it is reachable only via the `skill_search`
 *     custom tool. Holds the long tail of domain skills.
 *
 * Distribution rule (purely physical):
 *   - bundled `01_Meta-Skills/*` → always-on
 *   - everything else            → router
 *
 * Both libraries accept user-added skills with the SAME on-disk format
 * (`<category>/<skill_name>/SKILL.md` + optional `references/` / `scripts/`),
 * so the user can drop a directory into either side and it just works.
 *
 * Pipeline (three stages, see issues #139/#140):
 *   - package time: skills ship read-only inside `@brainpilot/skills`.
 *   - deploy time:  this fn copies them into the two destinations above.
 *   - runtime:      Pi loads from `bp_template/skills/` via additionalSkillPaths;
 *                   `skill_search` reads `bp_template/skills-router/`.
 *
 * Preserve existing files except explicitly reviewed router references whose
 * bytes still match the shipped originals. Called from BOTH the CLI
 * `scaffold` and the runtime server startup.
 * It lives in `@brainpilot/runtime` (not the CLI) because the dependency
 * direction is cli → runtime.
 */
import { createRequire } from "node:module";
import { mkdir, readdir, copyFile, lstat, realpath } from "node:fs/promises";
import { constants as FS } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { updateSkillReference } from "./skill-reference-updates.js";

/**
 * Source category whose contents go into the always-on library. Anything else
 * ends up in the router library. Kept as a constant so a test can pin the
 * distribution rule explicitly.
 */
export const ALWAYS_ON_CATEGORY = "01_Meta-Skills";

/** Result of a materialize run. */
export interface MaterializeSkillsResult {
  /** Absolute always-on destination dir (`<dataRoot>/bp_template/skills`). */
  dest: string;
  /** Absolute router destination dir (`<dataRoot>/bp_template/skills-router`). */
  routerDest: string;
  /** Absolute source dir (the bundled `@brainpilot/skills` skills/). */
  source: string | null;
  /** Files freshly copied into the always-on dir. */
  copied: number;
  /** Files skipped (already existed) in the always-on dir. */
  skipped: number;
  /** Files freshly copied into the router dir. */
  routerCopied: number;
  /** Files skipped (already existed) in the router dir. */
  routerSkipped: number;
  /** Unedited router references updated in place. */
  routerUpdated?: number;
}

/**
 * Locate the bundled `skills/` directory of the `@brainpilot/skills` package.
 * Resolves the package via `require.resolve` so it works under workspace
 * symlinks, flat npm `node_modules`, and the Docker image alike. Returns null
 * if the package can't be resolved (skills are a convenience, not a hard dep).
 */
export function resolveBundledSkillsDir(from: string = import.meta.url): string | null {
  try {
    const require = createRequire(from);
    // package.json is always at the package root; skills/ sits beside it.
    const pkgJson = require.resolve("@brainpilot/skills/package.json");
    return join(dirname(pkgJson), "skills");
  } catch {
    return null;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

// Never descend into a linked directory, including a dangling link.
async function ensureDirectory(path: string): Promise<boolean> {
  try {
    await mkdir(path, { recursive: true });
    return (await lstat(path)).isDirectory();
  } catch (err) {
    if (["EEXIST", "ENOTDIR", "ELOOP"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
}

/**
 * Copy missing files and check pinned updates only in the router library.
 */
async function copyTreeSkipExisting(
  src: string,
  dst: string,
  counters: { copied: number; skipped: number; updated: number },
  routerRoot?: string,
): Promise<void> {
  if (!await ensureDirectory(dst)) return;
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = join(src, entry.name);
    const to = join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyTreeSkipExisting(from, to, counters, routerRoot);
    } else if (entry.isFile()) {
      if (await exists(to)) {
        if (routerRoot && await updateSkillReference(relative(routerRoot, to), from, to)) {
          counters.updated++;
        } else {
          counters.skipped++;
        }
        continue;
      }
      try {
        await copyFile(from, to, FS.COPYFILE_EXCL);
        counters.copied++;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        counters.skipped++;
      }
    }
    // symlinks / other types are intentionally ignored — skill content is
    // plain files and directories.
  }
}

/**
 * Materialize the bundled skills, splitting by source category:
 * `01_Meta-Skills/*` → always-on dir, every other top-level category → router
 * dir. Fill missing files and apply only exact router reference updates.
 * Local edits are preserved. Safe to call on every launch. A
 * no-op (all counts 0) when the package can't be resolved or the source is
 * empty/absent.
 */
export async function materializeSkills(dataRoot: string): Promise<MaterializeSkillsResult> {
  // The caller chooses the data root (possibly an alias or an external disk).
  // Resolve it once. Do not follow links *inside* either skill library.
  await mkdir(resolve(dataRoot), { recursive: true });
  const template = join(await realpath(resolve(dataRoot)), "bp_template");
  const dest = join(template, "skills");
  const routerDest = join(template, "skills-router");
  const source = resolveBundledSkillsDir();
  const alwaysOn = { copied: 0, skipped: 0, updated: 0 };
  const router = { copied: 0, skipped: 0, updated: 0 };

  // Always ensure both destination dirs exist so loaders / the router tool
  // have a stable path even when the source is missing or empty.
  const ready = await ensureDirectory(template);
  const canCopyAlwaysOn = ready && await ensureDirectory(dest);
  const canCopyRouter = ready && await ensureDirectory(routerDest);

  if (source && (await exists(source))) {
    const topLevel = await readdir(source, { withFileTypes: true });
    for (const entry of topLevel) {
      if (!entry.isDirectory()) continue; // skip stray files at the source root
      const from = join(source, entry.name);
      if (entry.name === ALWAYS_ON_CATEGORY) {
        // Mount the meta-skills directory at the SAME relative path inside the
        // always-on library so a user-added meta-skill drops in identically.
        const to = join(dest, entry.name);
        if (canCopyAlwaysOn) await copyTreeSkipExisting(from, to, alwaysOn);
      } else {
        const to = join(routerDest, entry.name);
        if (canCopyRouter) await copyTreeSkipExisting(from, to, router, routerDest);
      }
    }
  }

  return {
    dest: join(dataRoot, "bp_template", "skills"),
    routerDest: join(dataRoot, "bp_template", "skills-router"),
    source: source && (await exists(source)) ? source : null,
    copied: alwaysOn.copied,
    skipped: alwaysOn.skipped,
    routerCopied: router.copied,
    routerSkipped: router.skipped,
    routerUpdated: router.updated,
  };
}
