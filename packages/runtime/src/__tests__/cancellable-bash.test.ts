import { describe, expect, it, vi } from "vitest";
import { wrapCancellableBash } from "../agent-factory.js";

function bashDefinition(execute: (...args: any[]) => Promise<unknown>) {
  return {
    name: "bash",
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

describe("cancellable Pi bash wrapper", () => {
  it("forwards args/update/context and aborts only the selected invocation", async () => {
    const update = vi.fn();
    const context = { cwd: "/workspace" };
    const execute = vi.fn(async (
      _id: string,
      _args: Record<string, unknown>,
      signal: AbortSignal,
      onUpdate?: (value: unknown) => void,
      receivedContext?: unknown,
    ) => new Promise((_resolve, reject) => {
      expect(onUpdate).toBe(update);
      expect(receivedContext).toBe(context);
      signal.addEventListener("abort", () => reject(new Error("line one\nCommand aborted")), { once: true });
    }));
    const controllers = new Map<string, AbortController>();
    const wrapped = wrapCancellableBash(bashDefinition(execute), controllers);
    const runSignal = new AbortController();
    const pending = wrapped.execute("tool-1", { command: "sleep 60", timeout: 60 }, runSignal.signal, update, context);

    expect(controllers.has("tool-1")).toBe(true);
    controllers.get("tool-1")!.abort();
    await expect(pending).rejects.toThrow("line one\nCommand aborted\nCommand interrupted by user");
    expect(runSignal.signal.aborted).toBe(false);
    expect(controllers.has("tool-1")).toBe(false);
    expect(execute).toHaveBeenCalledWith("tool-1", { command: "sleep 60", timeout: 60 }, expect.any(AbortSignal), update, context);
  });

  it("supports Pi invoking a tool without a run signal", async () => {
    const controllers = new Map<string, AbortController>();
    const execute = async (_id: string, _args: Record<string, unknown>, signal?: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("partial")), { once: true });
      });
    const wrapped = wrapCancellableBash(bashDefinition(execute), controllers);
    const pending = wrapped.execute("tool-no-signal", { command: "sleep 60", timeout: 60 }, undefined);
    controllers.get("tool-no-signal")!.abort();
    await expect(pending).rejects.toThrow("partial\nCommand interrupted by user");
  });

  it("preserves task-abort errors instead of relabelling them as a user script stop", async () => {
    const execute = async (_id: string, _args: Record<string, unknown>, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Task aborted")), { once: true });
      });
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());
    const run = new AbortController();
    const pending = wrapped.execute("tool-2", { command: "sleep 60", timeout: 60 }, run.signal);
    run.abort();
    await expect(pending).rejects.toThrow("Task aborted");
  });

  it("defaults an omitted timeout to 120 seconds and clamps values above 300 seconds", async () => {
    const execute = vi.fn(async () => ({ content: [] }));
    const wrapped = wrapCancellableBash(bashDefinition(execute), new Map());
    const parameters = wrapped.parameters as { required: string[]; properties: Record<string, Record<string, unknown>> };

    expect(parameters.required).toEqual(["command"]);
    expect(parameters.properties.timeout).toMatchObject({ type: "number", minimum: 1 });
    expect(parameters.properties.timeout.description).toMatch(/default 120.*maximum 300/);
    await wrapped.execute("missing", { command: "pwd" }, undefined);
    expect(execute).toHaveBeenLastCalledWith(
      "missing",
      { command: "pwd", timeout: 120 },
      expect.any(AbortSignal),
      undefined,
      undefined,
    );
    await wrapped.execute("long", { command: "pwd", timeout: 301 }, undefined);
    expect(execute).toHaveBeenLastCalledWith(
      "long",
      { command: "pwd", timeout: 300 },
      expect.any(AbortSignal),
      undefined,
      undefined,
    );
    await expect(wrapped.execute("zero", { command: "pwd", timeout: 0 }, undefined)).rejects.toThrow(/at least 1/i);
    // Direct `execute` bypasses Pi's schema coercion, so a raw string is still
    // rejected at this layer; the model-facing path is covered in
    // tool-args-bash-timeout.test.ts ("30" coerces to 30).
    await expect(wrapped.execute("text", { command: "pwd", timeout: "30" }, undefined)).rejects.toThrow(/at least 1/i);
  });
});
