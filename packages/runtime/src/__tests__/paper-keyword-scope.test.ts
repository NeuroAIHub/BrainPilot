import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { searchPapers } from "../tools/kb/search-papers.js";

vi.mock("node:fs/promises", async importOriginal => {
  const files = await importOriginal<typeof import("node:fs/promises")>();
  return { ...files, readFile: vi.fn(files.readFile) };
});
let kbRoot: string;
let body: string;
const same = "A synthetic EEG study";
beforeAll(async () => {
  kbRoot = await mkdtemp(join(tmpdir(), "paper-scope-"));
  const directory = join(kbRoot, "source");
  await mkdir(directory);
  body = join(directory, "body.mmd");
  await writeFile(body, "bodyonly " + "x".repeat(20_001));
  await writeFile(join(directory, "KB_source.json"), JSON.stringify({papers: [
    {title: same, authors: ["One"], published_date: "2020", journal: "A", mmd_path: body,
      abstract: "Neural decoding", extraction_status: "done"},
    {title: same, authors: ["Two"], published_date: "2024", journal: "B"},
    {title: "An unrelated study", mmd_path: join(directory,"missing.mmd")},
  ]}));
});
afterAll(async () => rm(kbRoot, {recursive:true,force:true}));

describe("Local metadata and full-paper keyword boundaries", () => {
  it("does not attempt to open paper paths when searching metadata", async () => {
    const calls = vi.mocked(readFile);
    calls.mockClear();
    for (const keywords of ["bodyonly", "unknown", "脑电", "10.1234/unknown", "EE"])
      expect(await searchPapers({kbRoot, keywords})).toEqual([]);
    const rows = await searchPapers({kbRoot, keywords: ["decoding", "unknown"]});
    expect(rows).toEqual([expect.objectContaining({journal:"A",keyword_hits:1})]);
    expect(rows[0]).not.toHaveProperty("mmd_path");
    expect(rows[0]).not.toHaveProperty("extraction_status");
    expect(calls.mock.calls.some(([path]) => String(path).endsWith(".mmd"))).toBe(false);
  });
  it("keeps exact filters, blank keywords, title collisions and hit ordering", async () => {
    expect(await searchPapers({kbRoot,title:same,keywords:"  , "})).toHaveLength(2);
    expect(await searchPapers({kbRoot,keywords:[]})).toHaveLength(3);
    expect(await searchPapers({kbRoot,title:same,authors:"One",published_year:2020,journal:"A"})).toHaveLength(1);
    expect(await searchPapers({kbRoot,keywords:"EEG",topk:1})).toEqual([expect.objectContaining({journal:"B"})]);
    expect(await searchPapers({kbRoot,keywords:"decoding",authors:"Two"})).toEqual([]);
  });
  it("still reads and pages supplied paths only in full-paper mode and handles absent files", async () => {
    const rows = await searchPapers({kbRoot,mode:"full-paper",keywords:"bodyonly",segment:2});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({metadata:{keyword_hits:1},segment_info:{segment:2,total_segments:2}});
    const missing = await searchPapers({kbRoot,mode:"full-paper",journal:"B"});
    expect(missing[0]).toMatchObject({mmd_content:""});
    expect(await searchPapers({kbRoot,mode:"full-paper",keywords:"missing"})).toEqual([]);
  });
});
