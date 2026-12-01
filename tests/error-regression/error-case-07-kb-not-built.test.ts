/**
 * Error case 07 — local knowledge base has not been built.
 *
 * The tool result must say "知识库还没建好，去建一个" and must never expose an
 * absolute /root/.brainpilot path or an internal .npy / .json filename.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KB_NOT_READY_MESSAGE,
  createGetDomainKnowledgeLocalTool,
  createSearchPapersLocalTool,
} from "../../packages/runtime/src/tools/kb/tools";

let root = "";
const original = process.env.BP_KB_ROOT;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bp-kb-missing-"));
  process.env.BP_KB_ROOT = root;
});
afterEach(async () => {
  if (original === undefined) delete process.env.BP_KB_ROOT;
  else process.env.BP_KB_ROOT = original;
  if (root) await rm(root, { recursive: true, force: true });
});

function textOf(result: { content: Array<{ text: string }> }): string {
  return result.content.map((part) => part.text).join("\n");
}

describe("error-case-07 KB not built", () => {
  it("returns setup copy without leaking local paths for retrieval and paper search", async () => {
    const retrieval = await createGetDomainKnowledgeLocalTool().execute({ query: "sleep staging" });
    expect(retrieval.isError).toBe(true);
    const retrievalText = textOf(retrieval);
    expect(retrievalText).toContain("知识库还没建好");
    expect(retrievalText).toContain("建一个");
    expect(retrievalText).not.toContain(root);
    expect(retrievalText).not.toMatch(/embeddings\.npy|chunks\.jsonl|\/root\/|\.brainpilot/);

    const papers = await createSearchPapersLocalTool().execute({ keywords: "eeg" });
    expect(papers.isError).toBe(true);
    const papersText = textOf(papers);
    expect(papersText).toBe(`ERROR: ${KB_NOT_READY_MESSAGE}`);
    expect(papersText).not.toContain(root);
    expect(papersText).not.toMatch(/KB_source\.json|\/root\/|\.brainpilot/);
  });
});
