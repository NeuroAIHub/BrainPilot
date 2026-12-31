import { chmod, link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { materializeSkills, resolveBundledSkillsDir } from "../materialize-skills.js";
import { updateSkillReference } from "../skill-reference-updates.js";

vi.mock("node:fs/promises", async load => {
  const fs = await load<typeof import("node:fs/promises")>();
  return { ...fs, open: vi.fn(fs.open), rename: vi.fn(fs.rename) };
});

const source = resolveBundledSkillsDir()!;
const trial = join("19_Pharmacology", "clinical-trials-database", "references", "clinical_trials_api.md");
const fda = join("19_Pharmacology", "openfda-database", "references", "api_endpoints.md");
const read = (file: string) => readFile(file, "utf8");

// Reconstruct the two 0.4.1 documents without shipping a second copy.
async function prior(path: string) {
  const text = await read(join(source, path));
  return path === trial
    ? text.replace("fields: `LastUpdatePostDate`,", "fields: `LastUpdatePostDate`, `NumericChange`,")
    : text.replace("Use dates in **YYYYMMDD** format. `YYYY-MM-DD` also works.", "openFDA requires dates in **YYYYMMDD** format (not ISO 8601).")
      .replace("✓ Also accepted", "✗ Will cause an API error")
      .replace("✗ No error, but the count is wrong", "✗ Will cause an API error");
}

let root: string;
let router: string;
async function seed(path: string, text: string) {
  const file = join(router, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  return file;
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "bp-reference-"));
  router = join(root, "bp_template", "skills-router");
});
afterEach(async () => {
  vi.clearAllMocks();
  await rm(root, { recursive: true, force: true });
});

it("corrects both shipped references, preserves mode and performs no second replacement", async () => {
  const file = await seed(trial, await prior(trial));
  await seed(fda, await prior(fda));
  await chmod(file, 0o640);
  const result = await materializeSkills(root);
  expect(result.routerUpdated).toBe(2);
  for (const path of [trial, fda]) expect(await read(join(router, path))).toBe(await read(join(source, path)));
  if (process.platform !== "win32") expect((await lstat(file)).mode & 0o777).toBe(0o640);
  expect(await materializeSkills(root)).toMatchObject({ routerCopied: 0, routerUpdated: 0 });
  expect(rename).toHaveBeenCalledTimes(2);
});

it("preserves local edits and matching bytes at another path", async () => {
  const edited = (await prior(fda)).replace("Date Formats", "Date formats");
  await seed(fda, edited);
  await seed(trial, await prior(trial));
  const other = await seed(join("19_Pharmacology", "chembl-database", "references", "api_endpoints.md"), await prior(fda));
  expect((await materializeSkills(root)).routerUpdated).toBe(1);
  expect(await read(join(router, fda))).toBe(edited);
  expect(await read(other)).toBe(await prior(fda));
});

it("does not install an unreviewed source or overwrite edits made during staging", async () => {
  const old = await prior(trial);
  const file = await seed(trial, old);
  const unknown = join(root, "other.md");
  await writeFile(unknown, "unreviewed");
  expect(await updateSkillReference(trial, unknown, file)).toBe(false);
  expect(await read(file)).toBe(old);
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(open).mockImplementationOnce(async (...args) => {
    const handle = await fs.open(...args);
    await writeFile(file, "edited during staging");
    return handle;
  });
  expect((await materializeSkills(root)).routerUpdated).toBe(0);
  expect(await read(file)).toBe("edited during staging");
  expect((await readdir(dirname(file))).some(n => n.startsWith(".bp-"))).toBe(false);
});

it("preserves the original on a failed rename and continues startup", async () => {
  const old = await prior(trial);
  const file = await seed(trial, old);
  vi.mocked(rename).mockRejectedValueOnce(new Error("simulated rename failure"));
  expect((await materializeSkills(root)).routerUpdated).toBe(0);
  expect(await read(file)).toBe(old);
  expect((await readdir(dirname(file))).some(n => n.startsWith(".bp-"))).toBe(false);
  expect(await read(join(router, fda))).toBe(await read(join(source, fda)));
});

it.skipIf(process.platform === "win32")("trusts a chosen root alias, never links inside it", async () => {
  const alias = join(root, "alias");
  const outside = join(root, "outside");
  await mkdir(outside);
  await symlink(root, alias);
  const file = await seed(trial, await prior(trial));
  await mkdir(dirname(dirname(join(router, fda))), { recursive: true });
  await symlink(outside, dirname(join(router, fda)));
  expect((await materializeSkills(alias)).routerUpdated).toBe(1);
  expect(await read(file)).toBe(await read(join(source, trial)));
  expect(await readdir(outside)).toEqual([]);
  await rm(file);
  const target = join(outside, "target");
  await symlink(target, file);
  await materializeSkills(alias);
  expect(await readdir(outside)).toEqual([]);
  await writeFile(target, await prior(trial));
  expect((await materializeSkills(alias)).routerUpdated).toBe(0);
  expect((await lstat(file)).isSymbolicLink()).toBe(true);
  expect(await read(target)).toBe(await prior(trial));
});

it.skipIf(process.platform === "win32")("leaves read-only and hard-linked files alone", async () => {
  const trialFile = await seed(trial, await prior(trial));
  await chmod(trialFile, 0o444);
  const file = await seed(fda, await prior(fda));
  await link(file, join(root, "alias"));
  expect((await materializeSkills(root)).routerUpdated).toBe(0);
  expect(await read(trialFile)).toBe(await prior(trial));
  expect((await lstat(file)).nlink).toBe(2);
});
