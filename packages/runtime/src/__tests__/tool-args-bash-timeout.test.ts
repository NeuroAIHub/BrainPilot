/**
 * #24a — production bash argument shapes.
 *
 * The only production failures attributable to bash were 27 calls that omitted
 * `timeout`, 18 empty objects, and 4 values above the ceiling. The timeout is
 * optional again (default 120s), oversized values run at 300s with a
 * model-facing note, and genuinely invalid deadlines still fail before execute.
 */
import { describe, expect, it, vi } from "vitest";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { wrapCancellableBash } from "../agent-factory.js";

const usage = {
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const assistantMessage = {
  role: "assistant", content: [], api: "anthropic-messages", provider: "fixture",
  model: "fixture", usage, stopReason: "toolUse", timestamp: Date.now(),
};

function bashDefinition(execute: (...args: any[]) => Promise<unknown>) {
  return {
    name: "bash",
    label: "bash",
    description: "Run a shell command",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: { type: "number", description: "optional timeout" },
      },
      required: ["command"],
    },
    execute,
  };
}

function run(tool: ReturnType<typeof bashDefinition>, args: Record<string, unknown>) {
  return runToolCall(
    { type: "toolCall", id: "tc-bash", name: "bash", arguments: args },
    {
      tools: [tool],
      assistantMessage: assistantMessage as never,
      context: { messages: [], tools: [tool] },
    },
  );
}

function text(result: { content?: Array<{ type: string; text?: string }> }): string {
  return (result.content ?? []).map((part) => part.text ?? "").join("\n");
}

describe("#24a bash timeout compatibility", () => {
  it("executes the 27 production calls that omitted timeout with the 120 second default", async () => {
    const execute = vi.fn(async () => ({ content: [{ type: "text", text: "ran" }] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    const outcome = await run(wrapped as never, { command: "pwd" });

    expect(outcome.isError).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![1]).toEqual({ command: "pwd", timeout: 120 });
  });

  it("executes the 4 over-limit calls at 300 seconds and puts the note first in the result", async () => {
    const execute = vi.fn(async () => ({ content: [{ type: "text", text: "ran" }] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    const outcome = await run(wrapped as never, { command: "pwd", timeout: 900 });

    expect(outcome.isError).toBe(false);
    expect(execute.mock.calls[0]![1]).toEqual({ command: "pwd", timeout: 300 });
    const parts = (outcome.result as { content: Array<{ type: string; text: string }> }).content;
    expect(parts[0]?.text).toMatch(/^Timeout exceeded the maximum \(300 seconds\)/);
    expect(parts[1]?.text).toBe("ran");
  });

  it("keeps the 18 empty-object calls as a missing-command validation error", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    const outcome = await run(wrapped as never, {});

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(/command/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects sub-second and non-numeric deadlines before execute", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    for (const timeout of [0, -1, 0.5, "30", Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(wrapped.execute("tc", { command: "pwd", timeout }, undefined))
        .rejects.toThrow(/at least 1 second/);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects raw non-numeric deadlines before Pi's schema coercion", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    for (const timeout of ["30", true, null, {}]) {
      const outcome = await run(wrapped as never, { command: "pwd", timeout });
      expect(outcome.isError).toBe(true);
      expect(text(outcome.result)).toMatch(/at least 1 second/);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes a correct explicit timeout through byte-for-byte", async () => {
    const execute = vi.fn(async () => ({ content: [{ type: "text", text: "ran" }] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());
    const args = { command: "pwd", timeout: 30 };

    const outcome = await run(wrapped as never, args);

    expect(outcome.isError).toBe(false);
    expect(JSON.stringify(execute.mock.calls[0]![1])).toBe(JSON.stringify(args));

    // Bypassing Pi's validation must not clone or rewrite the object either.
    await wrapped.execute("tc-direct", args, undefined);
    expect(execute.mock.calls[1]![1]).toBe(args);
  });
});
