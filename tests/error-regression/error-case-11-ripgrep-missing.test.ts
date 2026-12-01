/**
 * Error case 11 — ripgrep is unavailable on the host.
 *
 * Search must degrade to the built-in JS scanner and still return the hit;
 * the whole search feature must not fail.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wrapGrepWithFallback } from "../../packages/runtime/src/agent-factory";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bp-grep-fallback-"));
});
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function fakeGrep(error: Error | null) {
  return {
    name: "grep",
    execute: async () => {
      if (error) throw error;
      return { content: [{ type: "text", text: "from-official-rg" }] };
    },
  } as never;
}

describe("error-case-11 ripgrep missing", () => {
  it("falls back to the built-in search when rg cannot be downloaded", async () => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src", "notes.txt"), "first line\nneedle in the haystack\nlast line\n", "utf8");

    const tool = wrapGrepWithFallback(
      fakeGrep(new Error("ripgrep (rg) is not available and could not be downloaded")),
      dir,
    ) as { execute: (...args: any[]) => Promise<{ content: Array<{ text: string }> }> };

    const result = await tool.execute("tc-grep", { pattern: "needle", path: "src", limit: 10 }, undefined);
    const text = result.content.map((part) => part.text).join("\n");
    expect(text).toContain("src/notes.txt:2:");
    expect(text).toContain("needle in the haystack");
    expect(text).not.toContain("ripgrep");
  });

  it("passes normal rg results through unchanged", async () => {
    const tool = wrapGrepWithFallback(fakeGrep(null), dir) as {
      execute: (...args: any[]) => Promise<{ content: Array<{ text: string }> }>;
    };
    const result = await tool.execute("tc-grep", { pattern: "x" }, undefined);
    expect(result.content[0]!.text).toBe("from-official-rg");
  });
});
