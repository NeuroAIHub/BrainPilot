import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, type Stats } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { checkManagedPath, openManagedFile } from "../managed-files.js";
import { deliveryScripts } from "./delivery-activation.js";

export interface PairedDeliveryJob {
  root: string;
  workspace: string;
  scriptsDirectory: string;
  csv: string;
  id: string;
  group: string;
  time: string;
  before: string;
  after: string;
  value: string;
  lang: "zh" | "en";
  unit?: string;
  synthetic?: boolean;
  version: string;
  signal: AbortSignal;
  authorized: () => Promise<boolean>;
}

type Failure = "invalid_request" | "permission_denied" | "cancelled" | "timeout" | "input_changed"
  | "input_invalid" | "scripts_invalid" | "version_exists" | "runtime_unavailable" | "script_failed"
  | "output_invalid" | "verification_failed" | "workspace_changed" | "io_error";

export class PairedDeliveryError extends Error {
  constructor(readonly code: Failure, readonly exitCode: number | null = null) {
    super("Paired delivery: " + code);
  }
}

const names = ["deliver.py", "plot_individuals.py", "figure.png", "figure.csv", "report.md"] as const;
type Output = { name: typeof names[number]; data: Buffer };
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const same = (a: Stats | undefined, b: Stats) => a?.dev === b.dev && a.ino === b.ino;
const columns = ["id", "group", "time", "before", "after", "value"] as const;
const keys = new Set(["root", "workspace", "scriptsDirectory", "csv", ...columns,
  "lang", "unit", "synthetic", "version", "signal", "authorized"]);
const shortLabel = (s: unknown) => typeof s === "string" && /^[\p{L}\p{N}_][\p{L}\p{M}\p{N} ._/%()+-]{0,79}$/u.test(s);

function validate(job: PairedDeliveryJob) {
  if (!job || typeof job !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(job))
    || Reflect.ownKeys(job).some(k => typeof k !== "string" || !keys.has(k))
    || typeof job.root !== "string" || typeof job.workspace !== "string" || !isAbsolute(job.root) || !isAbsolute(job.workspace) || dirname(resolve(job.workspace)) !== resolve(job.root, "workspaces")
    || typeof job.scriptsDirectory !== "string" || !/^delivery-scripts-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.scriptsDirectory)
    || typeof job.csv !== "string" || !/^(?:\.attachments\/)?[\p{L}\p{N}_][\p{L}\p{M}\p{N} ._()-]{0,155}\.csv$/iu.test(job.csv)
    || typeof job.version !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(job.version)
    || !columns.every(key => shortLabel(job[key])) || job.before === job.after
    || new Set([job.id, job.group, job.time, job.value]).size !== 4
    || (job.lang !== "zh" && job.lang !== "en") || (job.unit !== undefined && (typeof job.unit !== "string" || !/^[\p{L}0-9%°µμ/²³^·_][\p{L}0-9%°µμ/²³^·_-]{0,23}$/u.test(job.unit)))
    || (job.synthetic !== undefined && typeof job.synthetic !== "boolean")
    || !(job.signal instanceof AbortSignal) || typeof job.authorized !== "function") throw new PairedDeliveryError("invalid_request");
}

// Bound the number of panels before Matplotlib allocates the canvas. Support
// standard double-quoted fields, but keep this workflow to one record per line.
function checkTable(input: Buffer, group: string) {
  const lines = new TextDecoder("utf-8", { fatal: true }).decode(input).split(/\r?\n/).filter(Boolean);
  if (lines.length < 2 || lines.length > 2001) throw new PairedDeliveryError("input_invalid");
  const groups = new Set<string>();
  let column = -1;
  for (const [i, line] of lines.entries()) {
    const fields: string[] = [];
    const pattern = /(?:"((?:[^"]|"")*)"|([^",]*)),/gy;
    const row = line + ",";
    while (pattern.lastIndex < row.length) {
      const match = pattern.exec(row);
      if (!match || fields.length >= 128) throw new PairedDeliveryError("input_invalid");
      fields.push(match[1]?.replace(/""/g, '"') ?? match[2]!);
    }
    if (!i) { column = fields.indexOf(group); continue; }
    const label = fields[column]?.trim();
    if (!label || !shortLabel(label) || groups.add(label).size > 6) throw new PairedDeliveryError("input_invalid");
  }
}

async function snapshot(root: string, file: string, limit: number, failure: Failure) {
  try {
    const handle = await openManagedFile(root, file);
    try {
      const stat = await handle.stat();
      if (stat.nlink !== 1 || !stat.size || stat.size > limit) throw new PairedDeliveryError(failure);
      const buffer = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const current = await handle.stat();
      if (bytesRead !== stat.size || current.size !== stat.size || current.ctimeMs !== stat.ctimeMs
        || !same(checkManagedPath(root, file), stat)) throw new PairedDeliveryError(failure);
      return { data: buffer.subarray(0, bytesRead), stat };
    } finally { await handle.close(); }
  } catch { throw new PairedDeliveryError(failure); }
}

async function inputs(j: PairedDeliveryJob, reread = false) {
  const input = await snapshot(j.root, join(j.workspace, j.csv), 1024 * 1024, reread ? "input_changed" : "input_invalid");
  const scripts = await Promise.all(deliveryScripts.map(async spec => {
    const file = await snapshot(j.root, join(j.workspace, j.scriptsDirectory, spec.name), 65536, "scripts_invalid");
    if (hash(file.data) !== spec.sha256) throw new PairedDeliveryError("scripts_invalid");
    return { ...file, name: spec.name };
  }));
  return { input, scripts };
}

// Never use the caller's PATH, working directory or environment for Python.
function interpreter(root: string) {
  if (process.platform === "linux") return "/usr/bin/python3";
  if (process.platform === "darwin") {
    const options = [join(homedir(), "miniconda3/bin/python3"), "/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"];
    const python = options.find(p => existsSync(p));
    if (python && !realpathSync(python).startsWith(realpathSync(root) + sep)) return python;
  }
  throw new PairedDeliveryError("runtime_unavailable");
}

async function runPython(j: PairedDeliveryJob, tmp: string, script: string, output: string): Promise<void> {
  const argv = ["-I", script, "input.csv", "--kind", "paired",
    ...columns.flatMap(k => ["--" + k, j[k]]), "--lang", j.lang,
    ...(j.unit ? ["--unit", j.unit] : []), ...(j.synthetic ? ["--synthetic"] : []), "--out", output];
  const env = { HOME: tmp, PATH: "/usr/bin:/bin", TMPDIR: tmp, MPLCONFIGDIR: join(tmp, "mpl"),
    XDG_CACHE_HOME: join(tmp, "cache"), LANG: "C.UTF-8", OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1" };
  if (j.signal.aborted) throw new PairedDeliveryError("cancelled");
  const child = spawn(interpreter(j.root), argv, { cwd: tmp, shell: false, detached: true, env, stdio: ["ignore", "ignore", "pipe"] });
  return new Promise((accept, reject) => {
    let failure: Failure | undefined;
    let diagnostic = "";
    function stop(reason: Failure) {
      failure ??= reason;
      // deliver.py starts the plotting subprocess in this same POSIX group.
      if (child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ }
    }
    const cancel = () => stop("cancelled");
    const timer = setTimeout(() => stop("timeout"), 30_000);
    j.signal.addEventListener("abort", cancel, { once: true });
    child.stderr.setEncoding("utf8").on("data", chunk => {
      if (diagnostic.length + chunk.length > 65536) stop("output_invalid");
      else diagnostic += chunk;
    });
    child.once("error", () => { failure ??= "runtime_unavailable"; });
    child.once("close", code => {
      clearTimeout(timer);
      j.signal.removeEventListener("abort", cancel);
      if (failure) return reject(new PairedDeliveryError(failure, child.pid ? code : null));
      if (code === 0) return accept();
      const missing = /ModuleNotFoundError|ImportError|no installed font covers/.test(diagnostic);
      reject(new PairedDeliveryError(missing ? "runtime_unavailable" : "script_failed", code));
    });
  });
}

async function outputs(tmp: string, dir: string, inputHash: string): Promise<Output[]> {
  const root = join(tmp, dir);
  if (!checkManagedPath(tmp, root)?.isDirectory() || (await readdir(root)).length !== names.length) {
    throw new PairedDeliveryError("output_invalid", 0);
  }
  return Promise.all(names.map(async name => {
    const { data } = await snapshot(tmp, join(root, name), name === "figure.png" ? 12 * 1024 * 1024 : 65536, "output_invalid");
    const script = deliveryScripts.find(s => s.name === name);
    if ((script && hash(data) !== script.sha256)
      || (name === "figure.png" && (data.length < 100 || data.toString("hex", 0, 8) !== "89504e470d0a1a0a"))
      || (name === "figure.csv" && !data.toString().startsWith("group,n,total,mean_change,"))
      || (name === "report.md" && ![inputHash, "(figure.png)", "(figure.csv)", "(deliver.py)", "(plot_individuals.py)"].every(t => data.includes(t)))) {
      throw new PairedDeliveryError("output_invalid", 0);
    }
    return { name, data };
  }));
}

export async function runPairedDelivery(request: PairedDeliveryJob) {
  let tmp: string | undefined;
  let completed: number | null = null;
  try {
    validate(request);
    const j = { ...request };
    const anchor = lstatSync(j.root);
    if (!anchor.isDirectory()) throw new PairedDeliveryError("workspace_changed");
    const workspace = checkManagedPath(j.root, j.workspace);
    if (!workspace?.isDirectory()) throw new PairedDeliveryError("workspace_changed");
    const target = join(j.workspace, j.version);
    async function authorize() {
      if (j.signal.aborted) throw new PairedDeliveryError("cancelled");
      if (await j.authorized().catch(() => false) !== true) throw new PairedDeliveryError("permission_denied");
      if (j.signal.aborted) throw new PairedDeliveryError("cancelled");
      if (!same(lstatSync(j.root), anchor) || !same(checkManagedPath(j.root, j.workspace), workspace!)) throw new PairedDeliveryError("workspace_changed");
      if (checkManagedPath(j.root, target)) throw new PairedDeliveryError("version_exists");
    }
    await authorize();
    const first = await inputs(j);
    try { checkTable(first.input.data, j.group); } catch { throw new PairedDeliveryError("input_invalid"); }
    const inputSha256 = hash(first.input.data);
    const tempBase = realpathSync(tmpdir());
    const work = realpathSync(j.workspace);
    if (tempBase === work || tempBase.startsWith(work + sep)) throw new PairedDeliveryError("workspace_changed");
    tmp = await mkdtemp(join(tempBase, "bp-paired-"));
    const seed = (file: string, data: Buffer) => writeFile(join(tmp!, file), data, { flag: "wx", mode: 0o600 });
    await seed("input.csv", first.input.data);
    for (const script of first.scripts) await seed(script.name, script.data);
    // Keep the version basename identical so the two reports can also
    // be compared byte for byte, including their revision labels.
    const dir = join("first", j.version);
    const check = join("replay", j.version);
    await mkdir(join(tmp, "first"), { mode: 0o700 });
    await mkdir(join(tmp, "replay"), { mode: 0o700 });
    await authorize();
    await runPython(j, tmp, "deliver.py", dir);
    completed = 0;
    await authorize();
    const files = await outputs(tmp, dir, inputSha256);
    await runPython(j, tmp, join(dir, "deliver.py"), check);
    const replay = await outputs(tmp, check, inputSha256);
    if (files.some((file, i) => !file.data.equals(replay[i]!.data))) throw new PairedDeliveryError("verification_failed", 0);

    // Publish from the same filesystem only after both runs agree. Reserve
    // the name exclusively before replacing our own empty directory.
    await authorize();
    const staged = await mkdtemp(join(j.root, ".paired-publish-"));
    const owner = lstatSync(staged);
    const ownsStage = () => same(lstatSync(j.root), anchor) && same(checkManagedPath(j.root, staged), owner);
    const written = new Map<string, Stats>();
    try {
      for (const file of files) {
        if (!ownsStage()) throw new PairedDeliveryError("workspace_changed");
        const path = join(staged, file.name);
        await writeFile(path, file.data, { mode: 0o600, flag: "wx" });
        written.set(path, lstatSync(path));
      }
      await authorize();
      const latest = await inputs(j, true);
      if (!same(latest.input.stat, first.input.stat) || hash(latest.input.data) !== inputSha256) throw new PairedDeliveryError("input_changed");
      if (latest.scripts.some((s, i) => !same(s.stat, first.scripts[i]!.stat))) throw new PairedDeliveryError("scripts_invalid");
      if (j.signal.aborted) throw new PairedDeliveryError("cancelled");
      if (!same(checkManagedPath(j.root, j.workspace), workspace) || !ownsStage()) throw new PairedDeliveryError("workspace_changed");
      for (const [path, stat] of written) {
        const now = checkManagedPath(j.root, path);
        if (!now || !same(now, stat) || !now.isFile() || now.nlink !== 1 || now.ctimeMs !== stat.ctimeMs) {
          throw new PairedDeliveryError("verification_failed");
        }
      }
      try { mkdirSync(target, { mode: 0o700 }); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new PairedDeliveryError("version_exists");
        throw e;
      }
      const reservation = lstatSync(target);
      try {
        if (!same(checkManagedPath(j.root, target), reservation)) throw new PairedDeliveryError("workspace_changed");
        renameSync(staged, target);
      } catch (e) {
        if (same(checkManagedPath(j.root, target), reservation)) rmdirSync(target);
        throw e;
      }
    } finally {
      // Never clean a replaced directory, or anything we did not stage.
      try {
        if (ownsStage()) {
          for (const [path, stat] of written) {
            const now = checkManagedPath(j.root, path);
            if (same(now, stat) && now?.ctimeMs === stat.ctimeMs) unlinkSync(path);
          }
          rmdirSync(staged);
        }
      } catch { /* Leave changed or ambiguous files alone. */ }
    }
    return { exitCode: 0, inputSha256, files: files.map(({ name, data }) =>
      ({ path: j.version + "/" + name, bytes: data.length, sha256: hash(data) })) };
  } catch (e) {
    if (e instanceof PairedDeliveryError) {
      if (["cancelled", "timeout", "runtime_unavailable", "script_failed"].includes(e.code)) throw e;
      throw new PairedDeliveryError(e.code, e.exitCode ?? completed);
    }
    throw new PairedDeliveryError("io_error", completed);
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
