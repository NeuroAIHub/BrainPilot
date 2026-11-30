/**
 * Error case 10 — bash command timeout.
 *
 * The failure must say "命令超时", preserve the partial stdout, and expose
 * "继续等待 / 终止" actions. Copy + partial output are fixed this round; the two
 * per-step actions are still missing and recorded as an expected failure.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../packages/web/src/i18n/useT", async () => {
  const { translate } = await import("../../packages/web/src/i18n/translate");
  return { useT: () => (key: string, vars?: Record<string, string | number>) => translate("zh-CN", key, vars) };
});

import { wrapCancellableBash } from "../../packages/runtime/src/agent-factory";
import { renderBubble } from "./bubble";

function bashDefinition(execute: (...args: any[]) => Promise<unknown>) {
  return {
    name: "bash",
    description: "Run a shell command",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: { type: "number" },
      },
      required: ["command", "timeout"],
    },
    execute,
  };
}

describe("error-case-10 command timeout", () => {
  it("labels a timeout and preserves the partial output", async () => {
    const wrapped = wrapCancellableBash(
      bashDefinition(async () => {
        throw new Error("line one\npartial result\nCommand timed out after 2 seconds");
      }),
      new Map(),
    );

    await expect(wrapped.execute("tc-bash", { command: "sleep 60", timeout: 2 }, undefined))
      .rejects.toThrow(/命令超时[\s\S]*partial result/);
  });

  it.fails("offers continue-waiting and terminate actions on the timeout card", () => {
    const { html } = renderBubble({
      level: "error",
      message: "命令超时（已有输出已保留）",
      details: "line one\npartial result",
      code: "TOOL_TIMEOUT",
      terminal: true,
      recoverable: true,
    });
    expect(html).toContain("继续等待");
    expect(html).toContain("终止");
  });
});
