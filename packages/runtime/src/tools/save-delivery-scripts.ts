import { createHash, randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { mkdir, open, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { checkManagedPath, openManagedFile } from "../managed-files.js";
import type { SystemTool, SystemToolResult } from "../types.js";
import { deliveryScripts, reviewedDeliveryScripts } from "./delivery-activation.js";

interface Scope {
  root: string;
  workspace: string;
  router: string;
  current(): object | undefined;
  permitted(): Promise<boolean>;
}

interface Saved {
  directory: string;
  folder: Stats;
  files: { path: string; sha256: string; bytes: number; identity: Stats }[];
}

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const same = (a: Stats | undefined, b: Stats) => a && a.dev === b.dev && a.ino === b.ino;
const error = (text: string): SystemToolResult => ({ isError: true, content: [{ type: "text", text }] });

/** One capability per Principal instance. A new admitted goal gets no prior reads. */
export function deliverySaver(scope: Scope, search: SystemTool) {
  const { workspace, root, router } = scope;
  const anchor = checkManagedPath(root, workspace);
  type Grant = { goal: object; reads: Set<string>; save?: Promise<Saved>; ready?: Saved; run: boolean; runUsage?: () => string | undefined };
  let grant: Grant | undefined;

  function live(g: Grant) {
    return grant === g && scope.current() === g.goal &&
      anchor?.isDirectory() && same(checkManagedPath(root, workspace), anchor);
  }

  async function verify(saved: Saved) {
    if (!same(checkManagedPath(root, join(workspace, saved.directory)), saved.folder)) throw Error();
    for (const file of saved.files) {
      const path = join(workspace, file.path);
      const handle = await openManagedFile(root, path);
      try {
        const st = await handle.stat();
        if (!same(st, file.identity) || st.nlink !== 1 || st.size !== file.bytes ||
            hash(await handle.readFile()) !== file.sha256) throw Error();
      } finally { await handle.close(); }
    }
  }

  async function save(g: Grant, scripts: Buffer[]): Promise<Saved> {
    const directory = "delivery-scripts-" + randomUUID();
    const dir = join(workspace, directory);
    if (!live(g) || checkManagedPath(root, dir)) throw Error();
    await mkdir(dir, { mode: 0o700 });
    const folder = checkManagedPath(root, dir);
    if (!folder?.isDirectory()) throw Error();
    const saved: Saved = { directory, folder, files: [] };
    const ownsDirectory = () => same(checkManagedPath(root, dir), folder);
    try {
      for (const [i, spec] of deliveryScripts.entries()) {
        const path = directory + "/" + spec.name;
        if (!live(g) || !ownsDirectory()) throw Error();
        const handle = await open(join(workspace, path), "wx", 0o600);
        try {
          const identity = await handle.stat();
          saved.files.push({ path, sha256: spec.sha256, bytes: scripts[i]!.length, identity });
          if (!live(g) || !ownsDirectory()) throw Error();
          await handle.writeFile(scripts[i]!);
        } finally { await handle.close(); }
      }
      if (!await scope.permitted() || !live(g)) throw Error();
      await verify(saved);
      if (!live(g)) throw Error();
      return saved;
    } catch {
      // Never recursively delete. Leave any changed, replaced or ambiguous item alone.
      for (const [i, file] of saved.files.entries()) {
        try {
          const path = join(workspace, file.path);
          if (!ownsDirectory() || !same(checkManagedPath(root, path), file.identity)) continue;
          const handle = await openManagedFile(root, path);
          try {
            const st = await handle.stat();
            if (!same(st, file.identity) || st.nlink !== 1 || st.size > file.bytes ||
                !(await handle.readFile()).equals(scripts[i]!.subarray(0, st.size))) continue;
          } finally { await handle.close(); }
          if (ownsDirectory() && same(checkManagedPath(root, path), file.identity)) await unlink(path);
        } catch { /* Skip unsafe cleanup. */ }
      }
      try { if (ownsDirectory()) await rmdir(dir); } catch { /* Never remove a nonempty folder. */ }
      throw Error();
    }
  }

  const tool: SystemTool = {
    name: "save_delivery_scripts",
    description: "For an authorized paired research handoff only. After browsing both verified scripts with skill_search, save the originals in a fresh workspace directory before delegating. Takes no arguments. Does not run them.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    prepareArguments(input) {
      if (!input || typeof input !== "object" || Array.isArray(input) || Reflect.ownKeys(input).length) {
        throw new Error("No files saved by this call. save_delivery_scripts takes an empty object only. Do not use a shell fallback.");
      }
      return input;
    },
    async execute(params) {
      if (!params || typeof params !== "object" || Array.isArray(params) || Reflect.ownKeys(params).length) {
        return error("No arguments accepted. No files saved.");
      }
      const g = grant;
      try {
        if (!g || !live(g) || !await scope.permitted()) throw Error();
        if (!checkManagedPath(root, router)?.isDirectory()) throw Error();
        const scripts = await reviewedDeliveryScripts(router);
        if (!scripts || !live(g)) throw Error();
        if (!deliveryScripts.every(s => g.reads.has(s.sha256))) {
          return error("First browse both original scripts with skill_search in this task. No files saved.");
        }
        const repeat = !!g.save;
        const saved = await (g.save ??= save(g, scripts));
        if (repeat) {
          if (!live(g) || !await scope.permitted()) throw Error();
          await verify(saved);
        }
        if (!live(g)) throw Error();
        const files = saved.files.map(({ path, sha256, bytes }) => ({ path, sha256, bytes }));
        g.ready = saved;
        const usage = g.run
          ? g.runUsage?.() ?? "Both files are saved. Execution is unavailable. Stop here. Do not use a shell fallback."
          : `Both scripts are saved together. Only if authorized, run python3 -I ${saved.directory}/deliver.py from the workspace root with the actual input path and required options. `
          + "Do not use cp, rewrite scripts or pre-create the --out directory. The script includes both files in its output. "
          + "Rerun deliver.py from that output with the same input and a different new --out directory.";
        const text = JSON.stringify({ status: repeat ? "already_saved" : "saved", directory: saved.directory, files, usage });
        return { content: [{ type: "text", text }] };
      } catch {
        return error("Cannot verify the request, permission or files. Stop and report this. Do not reconstruct or run scripts.");
      }
    },
  };

  return {
    tool,
    current: scope.current,
    setRunUsage(goal: object, usage: () => string | undefined) {
      if (grant?.goal === goal && grant.run) grant.runUsage = usage;
    },
    async savedDirectory(goal: object) {
      const g = grant;
      if (!g?.ready || goal !== g.goal || !g.run || !live(g) ||
          !deliveryScripts.every(s => g.reads.has(s.sha256)) || !await scope.permitted()) return;
      if (!checkManagedPath(root, router)?.isDirectory() || !await reviewedDeliveryScripts(router)) return;
      await verify(g.ready);
      if (live(g)) return g.ready.directory;
    },
    admit(goal: object, run = false) {
      if (goal !== scope.current()) return false;
      if (goal !== grant?.goal) grant = { goal, reads: new Set(), run };
      return true;
    },
    search: {
      ...search,
      async execute(params: Record<string, unknown>) {
        const g = grant;
        const spec = params.mode === "browse" && deliveryScripts.find(s => s.relativePath === params.relative_path);
        const result = await search.execute(params);
        if (g && spec && g === grant) {
          // Do not change the read result if the separate save permission expired.
          g.reads.delete(spec.sha256);
          try {
            if (!result.isError && result.content.length === 1 && hash(result.content[0]!.text) === spec.sha256 &&
                live(g) && await scope.permitted() && live(g)) g.reads.add(spec.sha256);
          } catch { /* No grant on a failed check. */ }
        }
        return result;
      },
    },
  };
}
