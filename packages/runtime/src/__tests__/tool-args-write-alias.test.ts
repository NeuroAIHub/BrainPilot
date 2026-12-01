/**
 * #24a — production write / send_message argument shapes.
 *
 * 7 write calls used `file_path` instead of `path`; that single alias is
 * accepted. write calls that omit content or path still fail validation.
 * send_message was removed from the runtime by #390 (6c597f5c), so its
 * historical schema is pinned here only to prove the failure is still a real
 * missing-content validation error rather than a truncation message.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createWriteToolDefinition } from "@brainpilot/pi-sdk";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { wrapWriteArgumentCompatibility } from "../agent-factory.js";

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

async function writeFixture() {
  const root = await mkdtemp(join(tmpdir(), "bp-write-args-"));
  roots.push(root);
  const official = createWriteToolDefinition(root);
  const execute = vi.fn(official.execute);
  const wrapped = wrapWriteArgumentCompatibility({ ...official, execute });
  const run = (args: Record<string, unknown>) => runToolCall(
    { type: "toolCall", id: "tc-write", name: "write", arguments: args },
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

function runFixtureTool(
  tool: { name: string; parameters: Record<string, unknown>; execute: (...args: any[]) => Promise<unknown> },
  args: Record<string, unknown>,
) {
  return runToolCall(
    { type: "toolCall", id: `tc-${tool.name}`, name: tool.name, arguments: args },
    {
      tools: [tool as never],
      assistantMessage: assistantMessage as never,
      context: { messages: [], tools: [tool as never] },
    },
  );
}

describe("#24a write file_path alias", () => {
  it("executes the 7 production calls that used content + file_path", async () => {
    const { root, execute, run } = await writeFixture();

    const outcome = await run({ content: "hello", file_path: "note.txt" });

    expect(outcome.isError).toBe(false);
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("hello");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![1]).toEqual({ path: "note.txt", content: "hello" });
  });

  it("prefers a real path when both path and file_path are present", async () => {
    const { root, run } = await writeFixture();

    const outcome = await run({ path: "real.txt", file_path: "alias.txt", content: "hello" });

    expect(outcome.isError).toBe(false);
    expect(await readFile(join(root, "real.txt"), "utf8")).toBe("hello");
    await expect(access(join(root, "alias.txt"))).rejects.toThrow();
  });

  it("keeps the 62 calls with only path as a missing-content validation error", async () => {
    const { execute, run } = await writeFixture();

    const outcome = await run({ path: "note.txt" });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/content/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps the 33 calls with only content as a missing-path validation error", async () => {
    const { execute, run } = await writeFixture();

    const outcome = await run({ content: "hello" });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/path/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not alias a non-string file_path", async () => {
    const { execute, run } = await writeFixture();

    const outcome = await run({ content: "hello", file_path: 42 });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/path/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes a correct write through byte-for-byte", async () => {
    const { root, execute, wrapped, run } = await writeFixture();
    const args = { path: "note.txt", content: "hello" };

    const prepared = wrapped.prepareArguments?.(args);
    expect(prepared).toBe(args);

    const outcome = await run(args);
    expect(outcome.isError).toBe(false);
    expect(JSON.stringify(execute.mock.calls[0]![1])).toBe(JSON.stringify(args));
    expect(await readFile(join(root, "note.txt"), "utf8")).toBe("hello");
  });

  it("keeps send_message's historical required-content error for to/msg_type-only calls", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    // Historical definition at 1ed7f608:packages/runtime/src/tools/system-tools.ts:55-66
    // (removed by #390, commit 6c597f5c).
    const historicalSendMessage = {
      name: "send_message",
      label: "send_message",
      description: "Send a message to another agent (e.g. principal or an expert).",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string" },
          to: { type: "string" },
          msg_type: { type: "string", enum: ["result_deliver", "task_delegate"] },
        },
        required: ["content"],
      },
      execute,
    };

    for (const args of [{ msg_type: "result_deliver", to: "principal" }, { to: "principal" }, {}]) {
      const outcome = await runFixtureTool(historicalSendMessage, args);
      expect(outcome.isError).toBe(true);
      expect(text(outcome.result)).toMatch(/content/);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});
