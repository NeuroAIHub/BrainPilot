/**
 * #24a — production bash argument shapes.
 *
 * The only production failures attributable to bash were 27 calls that omitted
 * `timeout`, 18 empty objects, and 4 values above the ceiling. The timeout is
 * optional again (default 120s), oversized values run at 300s with a
 * model-facing note, and every other input keeps the pre-#24a behavior.
 *
 * Pi coerces schema values before `execute` (`validation.js:49-60`, coerce:
 * true), so `"30"` used to become 30 and `true` used to become 1. The wrapper
 * must not reject those raw shapes ahead of Pi. Explicit `null` is the one
 * exception: while `timeout` was required a null was coerced to 0 and failed
 * `minimum: 1`; now that it is optional Pi would drop the null as "omitted",
 * so the wrapper rejects it to preserve the historical failure.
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

  // The exact table from the #24a regression: values Pi can coerce must keep
  // executing with the coercion result, not be rejected before validation.
  const coercible = [
    { label: '"30"', timeout: "30", seconds: 30 },
    { label: "true", timeout: true, seconds: 1 },
    { label: "30.5", timeout: 30.5, seconds: 30.5 },
  ] as const;

  it.each(coercible)("keeps $label executing as $seconds seconds", async ({ timeout, seconds }) => {
    const execute = vi.fn(async () => ({ content: [{ type: "text", text: "ran" }] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    const outcome = await run(wrapped as never, { command: "pwd", timeout });

    expect(outcome.isError).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![1]).toEqual({ command: "pwd", timeout: seconds });
  });

  const invalid = [
    { label: '"abc"', timeout: "abc", error: /expected number, got string/ },
    { label: "null", timeout: null, error: /at least 1 second/ },
    { label: "0", timeout: 0, error: /expected >= 1/ },
    { label: "-1", timeout: -1, error: /expected >= 1/ },
    { label: "{}", timeout: {}, error: /expected number, got object/ },
  ] as const;

  it.each(invalid)("rejects $label before execute", async ({ timeout, error }) => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    const outcome = await run(wrapped as never, { command: "pwd", timeout });

    expect(outcome.isError).toBe(true);
    expect(text(outcome.result)).toMatch(error);
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects numeric deadlines below one second when execute is called directly", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());

    for (const timeout of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(wrapped.execute("tc", { command: "pwd", timeout }, undefined))
        .rejects.toThrow(/at least 1 second/);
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
