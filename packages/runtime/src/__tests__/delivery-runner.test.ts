import { randomUUID, createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { appendFile, copyFile, link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveBundledSkillsDir } from "../materialize-skills.js";
import { deliveryScripts } from "../tools/delivery-activation.js";
import { type PairedDeliveryJob, runPairedDelivery } from "../tools/delivery-runner.js";

// Model only the process boundary. The runner still opens real reviewed files,
// validates its output, and commits or rejects a real temporary directory.
const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async importOriginal => ({ ...await importOriginal<typeof import("node:child_process")>(), spawn }));
let job: PairedDeliveryJob;
let gate: AbortController;
let input: string;
let target: string;
const table = "mouse,group,time,theta\nprivate-a,control,baseline,5\nprivate-a,control,followup,6\n";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "paired-job-"));
  const workspace = join(root, "workspaces", "session");
  const scriptsDirectory = "delivery-scripts-" + randomUUID();
  await mkdir(join(workspace, scriptsDirectory), { recursive: true });
  for (const file of deliveryScripts) await copyFile(join(resolveBundledSkillsDir()!, file.relativePath), join(workspace, scriptsDirectory, file.name));
  await mkdir(join(workspace, ".attachments"));
  input = join(workspace, ".attachments/test.csv");
  target = join(workspace, "result");
  await writeFile(input, table);
  gate = new AbortController();
  job = { root, workspace, scriptsDirectory, csv: ".attachments/test.csv", version: "result",
    signal: gate.signal, authorized: async () => true, group: "group", value: "theta",
    time: "time", before: "baseline", after: "followup", id: "mouse", lang: "zh", synthetic: true };
  spawn.mockReset();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(job.root, { recursive: true, force: true });
});

function child() {
  return Object.assign(new EventEmitter(), { stderr: new PassThrough(), pid: 1234567 });
}

function stubOutputs(omit?: string, changeReplay = false) {
  spawn.mockImplementation((_exe: string, args: string[], opts: { cwd: string }) => {
    const proc = child();
    void (async () => {
      const dest = join(opts.cwd, args.at(-1)!);
      await mkdir(dest);
      const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(100)]);
      const results = [
        ["report.md", sha(table) + " (figure.png) (figure.csv) (deliver.py) (plot_individuals.py)"],
        ["figure.csv", "group,n,total,mean_change,missing_after\ncontrol,1,1,1,0\n"],
        ["figure.png", png],
      ] as const;
      for (const [name, data] of results) if (name !== omit) await writeFile(join(dest, name), data);
      for (const script of deliveryScripts) await copyFile(join(opts.cwd, script.name), join(dest, script.name));
      if (changeReplay && args[1] !== "deliver.py") await appendFile(join(dest, "figure.png"), "x");
      proc.emit("close", 0);
    })().catch(() => proc.emit("close", 1));
    return proc;
  });
}

describe.skipIf(process.platform === "win32")("restricted paired delivery", () => {
  it.each([
    { csv: "../escape.csv" }, { csv: ".attachments/../test.csv" }, { csv: "/tmp/input.csv" },
    { csv: "nested/table.csv" }, { csv: "a.csv;echo" }, { version: "A/../b" }, { version: "0invalid" },
    { scriptsDirectory: "../../other" }, { lang: "zz" }, { unit: "--force" }, { time: "x\n--out" },
    { id: "group" }, { before: "followup" }, { env: { PATH: "/tmp" } }, { labelIds: true },
    { python: "/tmp/python" }, { synthetic: "true" },
  ])("rejects invalid input %j", async patch => {
    await expect(runPairedDelivery({ ...job, ...patch } as PairedDeliveryJob)).rejects.toMatchObject({ code: "invalid_request" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each(["hard", "soft", "larger", "too many panels", "script change", "missing script"])("rejects %s before spawning", async variant => {
    const script = join(job.workspace, job.scriptsDirectory, "deliver.py");
    if (variant === "hard") await link(input, join(job.workspace, "duplicate"));
    if (variant === "soft") {
      await rm(input);
      await symlink(script, input);
    }
    if (variant === "larger") await writeFile(input, Buffer.alloc(1024 * 1024 + 1));
    if (variant === "too many panels") await appendFile(input, Array.from({ length: 7 }, (_, i) => i + ",group" + i + ",baseline,5\n").join(""));
    if (variant === "script change") await appendFile(script, "# edited");
    if (variant === "missing script") await rm(script);
    await expect(runPairedDelivery(job)).rejects.toMatchObject({ code: variant.includes("script") ? "scripts_invalid" : "input_invalid" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("uses a private snapshot and isolated argument vector, then reruns the delivered pair", async () => {
    stubOutputs();
    const result = await runPairedDelivery(job);
    expect(result.files).toHaveLength(5);
    expect(result.inputSha256).toBe(sha(table));
    expect(JSON.stringify(result)).not.toContain("private-a");
    expect(spawn).toHaveBeenCalledTimes(2);
    for (const [exe, args, options] of spawn.mock.calls) {
      expect(exe).toMatch(/^\/.*python3$/);
      expect(options).toMatchObject({ detached: true, shell: false });
      expect(options.cwd).not.toContain(job.workspace);
      expect(options.env.HOME).toBe(options.cwd);
      expect(options.env.PYTHONPATH).toBeUndefined();
      expect(options.env.PATH).toBe("/usr/bin:/bin");
      expect(args[0]).toBe("-I");
      expect(args).toContain("--synthetic");
      expect(args).not.toContain("--label-ids");
      expect(args).not.toContain(job.csv);
      await expect(readdir(options.cwd)).rejects.toThrow();
    }
    expect(spawn.mock.calls[1]![1][1]).toBe("first/result/deliver.py");
    const original = await readFile(join(target, "figure.png"));
    await expect(runPairedDelivery(job)).rejects.toMatchObject({ code: "version_exists" });
    expect(await readFile(join(target, "figure.png"))).toEqual(original);
  });

  it.each(["figure.png", "figure.csv", "report.md", "replay"])("never publishes after missing or mismatched %s", async name => {
    stubOutputs(name, name === "replay");
    await expect(runPairedDelivery(job)).rejects.toMatchObject({ code: name === "replay" ? "verification_failed" : "output_invalid", exitCode: 0 });
    await expect(readdir(target)).rejects.toThrow();
  });

  it.each(["input", "permission", "script", "directory"])("rechecks %s as the output is published", async change => {
    stubOutputs();
    let changed = false;
    job.authorized = async () => {
      if (!changed && spawn.mock.calls.length === 2) {
        changed = true;
        if (change === "input") await appendFile(input, "x");
        if (change === "script") await appendFile(join(job.workspace, job.scriptsDirectory, "deliver.py"), "# edited");
        if (change === "directory") await mkdir(target);
      }
      return !changed || change !== "permission";
    };
    await expect(runPairedDelivery(job)).rejects.toMatchObject({ code: ({ input: "input_changed", permission: "permission_denied",
      script: "scripts_invalid", directory: "version_exists" } as Record<string, string>)[change] });
    expect(await readdir(job.root)).toEqual(["workspaces"]);
    expect(await readdir(target).catch(() => [])).toEqual([]);
  });

  it("never sends error output or paths back in a failure", async () => {
    const proc = child();
    spawn.mockImplementation(() => {
      queueMicrotask(() => { proc.stderr.write("private sample " + job.root); proc.emit("close", 7); });
      return proc;
    });
    const error = await runPairedDelivery(job).catch(e => e);
    expect(error).toMatchObject({ code: "script_failed", exitCode: 7 });
    expect(error.message).not.toContain("private");
    expect(error.message).not.toContain(job.root);
  });

  it.each(["cancelled", "timeout"])("stops the Python process group on %s", async code => {
    const proc = child();
    const kill = vi.spyOn(process, "kill").mockImplementation(() => { queueMicrotask(() => proc.emit("close", null)); return true; });
    const started = Promise.withResolvers<void>();
    spawn.mockImplementation(() => { started.resolve(); return proc; });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = runPairedDelivery(job);
    await started.promise;
    if (code === "timeout") vi.advanceTimersByTime(30_000);
    else gate.abort();
    await expect(run).rejects.toMatchObject({ code, exitCode: null });
    expect(kill).toHaveBeenCalledWith(-proc.pid, "SIGKILL");
    await expect(readdir(target)).rejects.toThrow();
  });
});
