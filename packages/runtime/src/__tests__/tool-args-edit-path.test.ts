/**
 * #24a — production edit argument shapes.
 *
 * 43 + 40 calls put the shared path inside every edits[] entry. The wrapper
 * lifts it only when every entry carries the same path; it never invents a
 * missing oldText and leaves mixed paths to the original validation error.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createEditToolDefinition } from "@brainpilot/pi-sdk";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { wrapEditArgumentCompatibility } from "../agent-factory.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

const usage = {
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const assistantMessage = {
  role: "assistant", content: [], api: "anthropic-messages", provider: "fixture",
  model: "fixture", usage, stopReason: "toolUse", timestamp: Date.now(),
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "bp-edit-args-"));
  roots.push(root);
  await writeFile(join(root, "note.txt"), "hello\nworld\n", "utf8");
  const official = createEditToolDefinition(root);
  const execute = vi.fn(official.execute);
  const wrapped = wrapEditArgumentCompatibility({ ...official, execute });
  const run = (args: Record<string, unknown>) => runToolCall(
    { type: "toolCall", id: "tc-edit", name: "edit", arguments: args },
    {
      tools: [wrapped as never],
      assistantMessage: assistantMessage as never,
      context: { messages: [], tools: [wrapped as never] },
    },
  );
  return { root, execute, wrapped, run };
}

function text(result: { content?: Array<{ type: string; text?: string }> }): string {
  return (result.content ?? []).map((part) => part.text ?? "").join("\n");
}

describe("#24a edit path compatibility", () => {
  it("executes the 40 production calls that put the same path in every edit", async () => {
    const { root, execute, run } = await fixture();
    const args = {
      edits: [
        { oldText: "hello", newText: "hi", path: "note.txt" },
        { oldText: "world", newText: "earth", path: "note.txt" },
      ],
    };

    const outcome = await run(args);

    expect(outcome.isError).toBe(false);
    expect(text(outcome.result)).toContain("Successfully replaced 2 block(s)");
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("hi\nearth\n");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![1]).toEqual({
      path: "note.txt",
      edits: [{ oldText: "hello", newText: "hi" }, { oldText: "world", newText: "earth" }],
    });
  });

  it("lifts the path for the 43 calls that also lack oldText, then still rejects the missing oldText", async () => {
    const { root, execute, run } = await fixture();
    const args = { edits: [{ newText: "world", path: "note.txt" }] };

    const outcome = await run(args);

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/oldText/);
    expect(execute).not.toHaveBeenCalled();
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("hello\nworld\n");
  });

  it("keeps the 19 calls with no path anywhere as a missing-path validation error", async () => {
    const { execute, run } = await fixture();

    const outcome = await run({ edits: [{ oldText: "hello", newText: "world" }] });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/path/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not lift conflicting edit paths", async () => {
    const { execute, run } = await fixture();

    const outcome = await run({
      edits: [
        { oldText: "hello", newText: "world", path: "note.txt" },
        { oldText: "world", newText: "again", path: "other.txt" },
      ],
    });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/path/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not lift when only some edits carry a path", async () => {
    const { execute, run } = await fixture();

    const outcome = await run({
      edits: [
        { oldText: "hello", newText: "world", path: "note.txt" },
        { oldText: "world", newText: "again" },
      ],
    });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/path/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes a correct edit through byte-for-byte", async () => {
    const { execute, wrapped, run } = await fixture();
    const args = { path: "note.txt", edits: [{ oldText: "hello", newText: "hi" }] };

    const prepared = wrapped.prepareArguments?.(args);
    expect(prepared).toBe(args);

    const outcome = await run(args);
    expect(outcome.isError).toBe(false);
    expect(JSON.stringify(execute.mock.calls[0]![1])).toBe(JSON.stringify(args));
  });

  it("keeps Pi's existing legacy top-level oldText/newText shim working", async () => {
    const { root, run } = await fixture();

    const outcome = await run({ path: "note.txt", oldText: "hello", newText: "legacy" });

    expect(outcome.isError).toBe(false);
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("legacy\nworld\n");
  });
});
