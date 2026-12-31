import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { materializeSkills } from "../materialize-skills.js";
import { deliverySaver } from "../tools/save-delivery-scripts.js";
import { deliveryScripts } from "../tools/delivery-activation.js";
import { searchSkills } from "../tools/skill-search.js";

let root: string;
let workspace: string;
let router: string;
let goal: object | undefined;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bp-save-check-"));
  workspace = join(root, "workspaces", "synthetic");
  await mkdir(workspace, { recursive: true });
  router = (await materializeSkills(root)).routerDest;
  goal = {};
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function fixture(permitted: () => Promise<boolean>) {
  const saver = deliverySaver({ root, workspace, router, current: () => goal, permitted }, {
    name: "skill_search", description: "", parameters: {},
    async execute(input) {
      const text = await searchSkills(router, { mode: "browse", relative_path: String(input.relative_path) });
      return { content: [{ type: "text", text }] };
    },
  });
  const both = () => Promise.all(deliveryScripts.map(s =>
    saver.search.execute({ mode: "browse", relative_path: s.relativePath })));
  return { ...saver, both };
}

it("cannot bank prior reads or transfer either read to a new goal", async () => {
  const f = fixture(async () => true);
  await f.both();
  expect(f.admit(goal!)).toBe(true);
  expect((await f.tool.execute({})).isError).toBe(true);
  await f.both();
  const old = goal;
  goal = {};
  expect(f.admit(old!)).toBe(false);
  expect(f.admit(goal)).toBe(true);
  expect((await f.tool.execute({})).isError).toBe(true);
  expect(await readdir(workspace)).toEqual([]);
});

it("cannot count a read obtained with saving disabled", async () => {
  let permission = false;
  const f = fixture(async () => permission);
  f.admit(goal!);
  await f.both();
  permission = true;
  expect((await f.tool.execute({})).isError).toBe(true);
  expect(await readdir(workspace)).toEqual([]);
});

it("interrupting before commit removes only this request's unchanged files", async () => {
  const f = fixture(async () => {
    const [name] = await readdir(workspace);
    if (name) {
      await appendFile(join(workspace, name, "deliver.py"), "# independent change");
      await writeFile(join(workspace, name, "personal.md"), "keep this", { flag: "wx" });
      goal = undefined;
    }
    return true;
  });
  f.admit(goal!);
  await f.both();
  expect((await f.tool.execute({})).isError).toBe(true);
  const [dir] = await readdir(workspace);
  expect((await readdir(join(workspace, dir!))).sort()).toEqual(["deliver.py", "personal.md"]);
  expect(await readFile(join(workspace, dir!, "personal.md"), "utf8")).toBe("keep this");
  expect(await readFile(join(workspace, dir!, "deliver.py"), "utf8")).toMatch(/# independent change$/);
});

it("revocation before readback refuses and removes a fresh, untouched partial pair", async () => {
  const f = fixture(async () => (await readdir(workspace)).length === 0);
  f.admit(goal!);
  await f.both();
  expect((await f.tool.execute({})).isError).toBe(true);
  expect(await readdir(workspace)).toEqual([]);
});
